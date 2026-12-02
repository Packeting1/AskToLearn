"""长对话压缩（Compaction）：把较早的轮次换成一段"前情提要"，避免超出模型上下文。

前端每轮都把整段对话（含图片）一起发到 `/chat`，后端不保存历史，所以只能在这里压缩：
把要丢弃的前半段交给模型总结成一段摘要，替换成一条消息，最近几轮原样保留。
摘要按对话 id 存起来（`SummaryStore`），下一轮只把"旧摘要 + 新增的几轮"交给模型滚动更新。
压缩失败（模型报错、超时）一律退化成"不压缩"，`/chat` 不能因此失败。

送去总结的只有正文：图片换成"（图片）"，思考过程和工具调用的输入输出都不发——
工具结果常是整页网页，太大，而结论已经写在助手的正文里。出题和询问学生例外，各留一行
（做对做错、学生怎么答），它们是掌握情况和了解程度的证据，正文里没有。
"""

import asyncio
import hashlib
import logging
from collections.abc import Sequence

from pydantic_ai import ModelSettings
from pydantic_ai.models import Model
from pydantic_ai.ui.vercel_ai.request_types import (
    DynamicToolUIPart,
    FileUIPart,
    ReasoningUIPart,
    TextUIPart,
    ToolUIPart,
    UIMessage,
)

from asktolearn.config import Settings
from asktolearn.services.exercises import summary_line
from asktolearn.services.llm import run_once
from asktolearn.services.summaries import StoredSummary, SummaryStore

logger = logging.getLogger(__name__)

# 摘要消息的正文以此开头，方便在日志和模型输出里认出这是压缩出来的内容。
SUMMARY_PREFIX = "[前情提要]"

# 默认保留最近 6 条（约 3 轮）。太少会让模型丢掉上一题的上下文，太多则省不下多少 token。
DEFAULT_KEEP_LAST = 6

# 估算用的粗糙常量。西文平均 4 个字符 1 个 token；中文和公式符号按 1 字符 1 token 算，
# 因为它们通常是多字节的、token 密度高。图片按固定值算，免得把 data URI 的长度当真。
_CHARS_PER_TOKEN = 4
_MESSAGE_OVERHEAD_TOKENS = 4
_IMAGE_TOKENS = 1000
# 这个码点以上基本是中日韩文字和全角标点。
_WIDE_CHAR_MIN = 0x2E7F

# 摘要请求本身也不能太长：超出时只保留最近的对话，前情提要里最新的内容最有用。
_MAX_TRANSCRIPT_CHARS = 48_000

SUMMARY_INSTRUCTIONS = """\
你在帮忙压缩一段学习对话：把它变成给后续轮次用的"前情提要"。

- 用中文，第三人称，客观、紧凑。
- 必须保留：学生问过的题目和关键条件、已经讲过的思路和结论、学生暴露的薄弱点和要求、还没解决的问题。
- 可以丢掉：寒暄、重复内容、中间的计算和推导细节。
- 数学公式用 LaTeX：行内用 $...$，独立公式用 $$...$$。
- 只输出提要正文：不要开场白，不要"以下是摘要"这类说明，不要分段标题。
- 不超过 400 字。
"""

SUMMARY_PROMPT = """\
学生正在备考研究生入学考试，下面是这段对话的早期部分，请按系统要求压缩成前情提要。

<对话开始>
{transcript}
<对话结束>
"""

ROLLING_PROMPT = """\
学生正在备考研究生入学考试。下面是这段对话此前的前情提要，以及提要之后新增的对话，
请把两者合并成一份新的前情提要，按系统要求压缩。

<已有提要>
{summary}
</已有提要>

<新增对话>
{transcript}
</新增对话>
"""

_ROLE_LABELS = {"user": "学生", "assistant": "老师", "system": "系统"}


def estimate_tokens(messages: Sequence[UIMessage]) -> int:
    """粗估一段历史的 token 数。

    正文、思考过程、图片和工具输出都要算：工具输出会经 `present_history` 变成文字再发给
    模型，整道真题、搜索结果、整页网页都能有几千字，漏掉它会让压缩触发得太晚。
    """
    total = 0
    for message in messages:
        total += _MESSAGE_OVERHEAD_TOKENS
        for part in message.parts:
            if isinstance(part, FileUIPart):
                total += _IMAGE_TOKENS
            elif isinstance(part, TextUIPart | ReasoningUIPart):
                total += _text_tokens(part.text)
            elif isinstance(part, ToolUIPart | DynamicToolUIPart):
                output = getattr(part, "output", None)
                if output is not None:
                    total += _text_tokens(str(output))
    return total


def needs_compaction(messages: Sequence[UIMessage], settings: Settings) -> bool:
    """开了压缩、并且估算用量超过上下文窗口的 compaction_ratio 时才压。"""
    if not settings.compaction_enabled:
        return False
    return estimate_tokens(messages) > settings.llm_context_tokens * settings.compaction_ratio


async def compact_if_needed(
    messages: Sequence[UIMessage],
    settings: Settings,
    *,
    chat_id: str,
    model: Model | str | None,
    model_settings: ModelSettings | None = None,
    store: SummaryStore | None = None,
    keep_last: int = DEFAULT_KEEP_LAST,
) -> list[UIMessage]:
    """`/chat` 用的入口：没开压缩或没超阈值时原样返回，不产生任何模型请求。"""
    if not needs_compaction(messages, settings):
        return list(messages)
    return await compact(
        messages,
        model=model,
        max_wait=settings.compaction_timeout,
        keep_last=keep_last,
        model_settings=model_settings,
        chat_id=chat_id,
        store=store,
    )


async def compact(
    messages: Sequence[UIMessage],
    *,
    model: Model | str | None,
    max_wait: float,
    keep_last: int = DEFAULT_KEEP_LAST,
    model_settings: ModelSettings | None = None,
    chat_id: str | None = None,
    store: SummaryStore | None = None,
) -> list[UIMessage]:
    """把较早的轮次换成一段中文摘要，返回 `[摘要] + 最近 keep_last 条`。

    `chat_id` 和 `store` 都给了才会续用、保存摘要。`max_wait` 只限制模型那一次调用：
    摘要发生在响应头之前，等得太久会撞上反代的读超时。
    任何异常都会退化成原样返回，绝不让调用方失败。
    """
    original = list(messages)
    cut = _cut_index(original, keep_last)
    if model is None or cut <= 0:
        return original
    prefix = original[:cut]
    try:
        summary = await _summarize(
            prefix,
            model=model,
            max_wait=max_wait,
            model_settings=model_settings,
            chat_id=chat_id,
            store=store,
        )
    except Exception as error:  # 模型报错、超时、返回格式不对都只是放弃压缩
        logger.warning("压缩历史失败，改为原样发送 %d 条消息：%s", len(original), error)
        return original
    if not summary:
        return original
    return [_summary_message(summary, _fingerprint(prefix)), *original[cut:]]


def _text_tokens(text: str) -> int:
    wide = sum(1 for char in text if ord(char) > _WIDE_CHAR_MIN)
    return (len(text) - wide) // _CHARS_PER_TOKEN + wide


def _cut_index(messages: Sequence[UIMessage], keep_last: int) -> int:
    """压缩与保留的分界：保留 `messages[cut:]`。

    保留段必须从一条 user 消息开始，否则历史会以没有提问的应答开头（传图时尤其明显），
    所以从 `len - keep_last` 往前退到最近一条 user 消息。退到头说明没有可压缩的部分。
    """
    # 至少保留最后一条：它是这一轮的提问，没有它就没有可回答的东西。
    cut = max(0, len(messages) - max(keep_last, 1))
    while cut > 0 and messages[cut].role != "user":
        cut -= 1
    return cut


def _fingerprint(messages: Sequence[UIMessage]) -> str:
    """同一批内容得到同一个值；存下来的摘要用它判断覆盖的是不是同一段历史。"""
    digest = hashlib.sha256()
    for message in messages:
        digest.update(message.role.encode())
        digest.update(b"\x1d")
        for part in message.parts:
            # 思考过程不参与：前端存历史时会去掉它，重开会话后指纹不能因此变掉。
            if isinstance(part, TextUIPart):
                digest.update(part.text.encode() + b"\x1e")
            elif isinstance(part, FileUIPart):
                # 图片换了，摘要就该重做，所以连 data URI 一起算。
                digest.update(part.url.encode() + b"\x1e")
    return digest.hexdigest()[:16]


def _message_text(message: UIMessage) -> str:
    """给摘要模型看的文本：只要正文和图片占位，思考和图片数据本身都不发。"""
    chunks: list[str] = []
    for part in message.parts:
        if isinstance(part, TextUIPart) and part.text.strip():
            chunks.append(part.text.strip())
        elif isinstance(part, FileUIPart):
            chunks.append("（图片）")
        elif isinstance(part, ToolUIPart | DynamicToolUIPart) and (line := summary_line(part)):
            chunks.append(line)
    return "\n".join(chunks)


def _transcript(messages: Sequence[UIMessage]) -> str:
    lines: list[str] = []
    for message in messages:
        text = _message_text(message)
        if text:
            lines.append(f"{_ROLE_LABELS.get(message.role, message.role)}：{text}")
    transcript = "\n\n".join(lines)
    if len(transcript) > _MAX_TRANSCRIPT_CHARS:
        transcript = "（更早的内容太长，已省略）\n" + transcript[-_MAX_TRANSCRIPT_CHARS:]
    return transcript


def _summary_message(summary: str, fingerprint: str) -> UIMessage:
    """摘要消息用 user 角色。

    system 会被 `manage_system_prompt='server'` 整条剥掉；assistant 则等于把提要伪装成
    模型自己说过的话，还可能和保留段开头的 user 消息形成奇怪的顺序。用 user 时它相当于
    学生自己交代的前情，和前一条提问合并成同一个请求，角色交替也保持合法。
    """
    return UIMessage(
        id=f"compaction-{fingerprint}",
        role="user",
        parts=[TextUIPart(text=f"{SUMMARY_PREFIX}\n{summary}")],
    )


async def _summarize(
    prefix: Sequence[UIMessage],
    *,
    model: Model | str,
    max_wait: float,
    model_settings: ModelSettings | None,
    chat_id: str | None,
    store: SummaryStore | None,
) -> str:
    """返回覆盖 `prefix` 的摘要：存着的摘要对得上就只总结新增的部分，对不上就从头来。"""
    fingerprint = _fingerprint(prefix)
    saved = None
    if store is not None and chat_id is not None:
        saved = await asyncio.to_thread(store.get, chat_id)
    # 指纹对不上说明前缀被改过或会话被截断，存着的摘要讲的已经不是这段内容了。
    if saved is not None and (
        saved.covered > len(prefix) or _fingerprint(prefix[: saved.covered]) != saved.fingerprint
    ):
        saved = None
    if saved is not None and saved.covered == len(prefix):
        return saved.text

    if saved is None:
        prompt = SUMMARY_PROMPT.format(transcript=_transcript(prefix))
    else:
        prompt = ROLLING_PROMPT.format(
            summary=saved.text, transcript=_transcript(prefix[saved.covered :])
        )
    summary = (
        await run_once(
            model,
            instructions=SUMMARY_INSTRUCTIONS,
            prompt=prompt,
            model_settings=model_settings,
            max_wait=max_wait,
        )
    ).strip()
    if summary and store is not None and chat_id is not None:
        await asyncio.to_thread(
            store.put, chat_id, StoredSummary(len(prefix), fingerprint, summary)
        )
    return summary
