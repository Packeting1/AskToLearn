"""Agent 的工具。

出题、询问学生、看画板由前端执行（外部工具）：这里校验入参，通过后用 `CallDeferred` 结束这一轮，
前端把输出放进助手消息提交回来，再续跑（见 `services/exercises.py`）。
展示图形和思维导图是服务端立即返回的；记忆和画像的读写是普通的同步工具。
"""

import logging
import sqlite3
from datetime import timedelta
from typing import Annotated, Literal

from pydantic import BaseModel, Field, field_validator
from pydantic_ai import CallDeferred, ModelRetry, RunContext
from pydantic_ai.messages import (
    ModelMessage,
    ModelRequest,
    ModelResponse,
    ToolCallPart,
    ToolReturnPart,
)

from asktolearn.agents.context import TutorAgent, TutorDeps
from asktolearn.bank import embeddings
from asktolearn.bank.embeddings import Embedder
from asktolearn.bank.models import BankSubject
from asktolearn.bank.store import BankMissing, BankStore
from asktolearn.bank.text import NO_BANK, search_text, semantic_search_text, stats_text
from asktolearn.services import bank_exercises
from asktolearn.services.bank_exercises import ASK_BANK_QUESTION, BankQuestionInput, check_askable
from asktolearn.services.exercises import (
    ASK_QUESTION,
    ASK_STUDENT,
    SHOW_VISUAL,
    STUDENT_SKIPPED,
    VIEW_BOARD,
    QuizInput,
    StudentQuestionInput,
)
from asktolearn.services.learning import PROFILE_KEYS, LearningStore
from asktolearn.services.memory import MemoryStore, NoteKind
from asktolearn.services.mindmap import SHOW_MINDMAP, MindmapInput
from asktolearn.services.plan import Day, PlanStore, Text, today_of

logger = logging.getLogger(__name__)

# 学生不该被一个劲儿地盘问：一次对话里最多两次。
MAX_STUDENT_QUESTIONS = 2
MAX_SEARCH = 10
MAX_VISUAL_BYTES = 20 * 1024

ASK_QUESTION_DESCRIPTION = """\
给学生出一道单选题检验刚讲的知识点。题目会展示给学生，由学生作答；
调用之后不要再写答案和解析，作答结果会在下一轮作为工具结果回来。"""

ASK_STUDENT_DESCRIPTION = """\
弹出一个小问题，向学生了解情况（目标、考试时间、基础、喜欢的讲法）。
有 profile_key 时，答案会自动记进画像。先回答完学生眼前的问题再问，一次只问一个。"""

VIEW_BOARD_DESCRIPTION = """\
取学生画板的当前内容（一张图）。学生在画板上做题、或要你看他写的过程时用；画板是空的会说明。"""

SHOW_VISUAL_DESCRIPTION = """\
给学生展示一个小而聚焦的可交互图形（函数图像、几何图、动画）。html 在没有网络的沙箱里运行。"""

SHOW_MINDMAP_DESCRIPTION = """\
给学生展示一张思维导图，用来梳理一章的知识框架。outline 是缩进大纲，节点写短语。"""

REMEMBER_DESCRIPTION = """\
把学生值得长期记住的信息存起来，以后的会话还记得。
适合存：常错的知识点、目标院校和专业、在考的科目、答题或讲解上的偏好。
不要存：这一题的具体步骤、临时条件、学生的私人信息。一条只写一句简短的事实。
replaces 填旧记忆的编号时，是把那一条改成新内容。"""

EXAM_STATS_DESCRIPTION = """\
查历年真题的题量、分值、题型、考点分布和选择题的答案字母分布。
学生问考什么、各题型多少分、哪个考点常考、答案分布怎样时先调它：数字只能来自这里，不要凭印象说。"""

SEARCH_QUESTIONS_DESCRIPTION = """\
按科目、年份、题型、考点或关键词取历年真题全文（含参考答案和解析），用来挑题或讲题。
出真题先在这里找到合适的题，再用 ask_bank_question 交给学生作答。年份题号记下来，回答里标明来源。"""

SEMANTIC_SEARCH_DESCRIPTION = """\
用学生自己的话找历年真题：按意思匹配，措辞不必和题干一致
（如「先换元再求极限的选择题」）。条件明确时用 search_questions；每条结果带相关度，题号要核对。"""

ASK_BANK_QUESTION_DESCRIPTION = """\
把一道题库里的真题出给学生作答。只支持有参考答案的选择题，多选也支持。
调用后立刻停下，不写答案和解析：前端会按 question_id 展示题目，作答结果下一轮作为工具结果回来。"""

SET_PROFILE_DESCRIPTION = (
    "在学生确认了某一项情况后，写进学生画像（会覆盖原来的值）。key 只能是："
    + "、".join(f"{key}（{label}）" for key, label in PROFILE_KEYS.items())
    + "。"
)

SET_PLAN_DESCRIPTION = """\
给学生排学习计划：替换所有未完成的计划项，已完成的保留。一次给出接下来 7–14 天，每天 1–3 项。"""
MAX_PLAN_ITEMS = 60
# 允许排到昨天（学生可能在补昨天的），最远约一年多后。
PLAN_DAYS_BEFORE = 1
PLAN_DAYS_AFTER = 400


class VisualInput(BaseModel):
    title: str = Field(min_length=1, max_length=60)
    html: str = Field(
        min_length=1, description="自包含的 HTML，可含 SVG、CSS 和内联 JS，不超过 20KB"
    )
    height: int = Field(default=320, ge=200, le=600, description="展示高度，像素")

    @field_validator("html")
    @classmethod
    def _small_enough(cls, html: str) -> str:
        if len(html.encode()) > MAX_VISUAL_BYTES:
            raise ValueError("html 不能超过 20KB，请精简")
        return html


def _student_calls(messages: list[ModelMessage]) -> list[ToolCallPart]:
    """真正问到了学生的调用；入参不合格被打回重试的不算，它们没到学生面前。"""
    returns = [
        part
        for message in messages
        if isinstance(message, ModelRequest)
        for part in message.parts
        if isinstance(part, ToolReturnPart)
    ]
    retried = {part.tool_call_id for part in returns if part.outcome == "retried"}
    return [
        part
        for message in messages
        if isinstance(message, ModelResponse)
        for part in message.parts
        if isinstance(part, ToolCallPart)
        and part.tool_name == ASK_STUDENT
        and part.tool_call_id not in retried
    ]


def _skipped_profile_keys(messages: list[ModelMessage], calls: list[ToolCallPart]) -> set[str]:
    """这次对话里学生点了"以后再说"的画像项。"""
    skipped = {
        part.tool_call_id
        for message in messages
        if isinstance(message, ModelRequest)
        for part in message.parts
        if isinstance(part, ToolReturnPart) and part.content == STUDENT_SKIPPED
    }
    keys: set[str] = set()
    for call in calls:
        if call.tool_call_id in skipped:
            try:
                key = call.args_as_dict().get("profile_key")
            except ValueError:
                continue
            if isinstance(key, str):
                keys.add(key)
    return keys


def _filled_profile_keys(learning: LearningStore) -> set[str]:
    try:
        return {item.key for item in learning.profile() if item.value is not None}
    except (sqlite3.Error, OSError):  # 读不出来就不拦：问重一次好过让整次回答失败
        logger.warning("读取画像失败，这次不检查画像项是否已有", exc_info=True)
        return set()


def _register_external_tools(
    agent: TutorAgent, learning: LearningStore | None, vision: bool
) -> None:
    @agent.tool_plain(name=ASK_QUESTION, description=ASK_QUESTION_DESCRIPTION, retries=2)
    def ask_question(quiz: QuizInput) -> str:
        raise CallDeferred

    @agent.tool(name=ASK_STUDENT, description=ASK_STUDENT_DESCRIPTION, retries=2)
    def ask_student(ctx: RunContext[TutorDeps], ask: StudentQuestionInput) -> str:
        # ctx.messages 里已经有这一次的调用，别把它自己算进去。
        calls = [c for c in _student_calls(ctx.messages) if c.tool_call_id != ctx.tool_call_id]
        if len(calls) >= MAX_STUDENT_QUESTIONS:
            raise ModelRetry(f"这次对话已经问过学生 {len(calls)} 次，不要再问了，直接继续回答。")
        # 没有学习存储时画像不落库，profile_key 无处可写，当作没填。
        if ask.profile_key is not None and learning is not None:
            if ask.profile_key not in PROFILE_KEYS:
                allowed = "、".join(PROFILE_KEYS)
                raise ModelRetry(f"profile_key 只能是 {allowed}，或者不填。")
            label = PROFILE_KEYS[ask.profile_key]
            if ask.profile_key in _filled_profile_keys(learning):
                raise ModelRetry(f"画像里已经有「{label}」了，不用再问；换一个还不了解的项。")
            if ask.profile_key in _skipped_profile_keys(ctx.messages, calls):
                raise ModelRetry(f"学生刚才跳过了「{label}」，这次对话里不要再问这一项。")
        raise CallDeferred

    if vision:

        @agent.tool_plain(name=VIEW_BOARD, description=VIEW_BOARD_DESCRIPTION)
        def view_board() -> str:
            raise CallDeferred


def _register_memory_tools(agent: TutorAgent, memory: MemoryStore) -> None:
    # 同步函数：pydantic-ai 会放进线程池，SQLite 等锁时不会卡住事件循环。
    @agent.tool_plain(name="remember", description=REMEMBER_DESCRIPTION)
    def remember(
        text: str,
        kind: NoteKind = "other",
        replaces: Annotated[int | None, Field(description="要改写的旧记忆编号")] = None,
    ) -> str:
        try:
            note = memory.add_note(text, kind, replaces)
        except ValueError as error:  # 空的、太长、类别不对：让模型改一下再记，不能让整次回答失败
            raise ModelRetry(str(error)) from error
        except (sqlite3.Error, OSError):  # 和读记忆一样，记不下来不该影响回答
            logger.warning("写入记忆失败", exc_info=True)
            return "这次没能记住，请继续回答。"
        return f"已经记住：{note.text}"

    @agent.tool_plain(name="forget", description="删除一条不再成立的记忆，id 是提示里的编号。")
    def forget(id: int) -> str:
        try:
            deleted = memory.delete_note(id)
        except (sqlite3.Error, OSError):
            logger.warning("删除记忆失败", exc_info=True)
            return "这次没能删除，请继续回答。"
        return "已经忘掉。" if deleted else f"没有编号为 {id} 的记忆。"


def _register_profile_tool(agent: TutorAgent, learning: LearningStore) -> None:
    @agent.tool_plain(name="set_profile", description=SET_PROFILE_DESCRIPTION)
    def set_profile(key: str, value: str) -> str:
        try:
            item = learning.set_profile(key, value)
        except ValueError as error:
            raise ModelRetry(str(error)) from error
        except (sqlite3.Error, OSError):
            logger.warning("写入画像失败", exc_info=True)
            return "这次没能记住，请继续回答。"
        return f"已记下：{item.label}：{item.value}" if item.value else f"已清除：{item.label}"


class PlanEntry(BaseModel):
    day: Day = Field(description="YYYY-MM-DD")
    text: Text


def _register_bank_tools(
    agent: TutorAgent,
    bank: BankStore,
    embedder: Embedder | None,
    query_instruction: str | None = None,
) -> None:
    """真题工具只在配置了题库时注册；库还没导入时由工具自己说一句，不让提问失败。"""

    @agent.tool_plain(name="exam_stats", description=EXAM_STATS_DESCRIPTION)
    def exam_stats(
        subject: BankSubject,
        by: Literal["year", "kind", "tag", "answer"] = "year",
        topic: Annotated[str | None, Field(description="考点名，如「极限」「阅读理解」")] = None,
        since: Annotated[int | None, Field(description="起始年份（含）")] = None,
        until: Annotated[int | None, Field(description="结束年份（含）")] = None,
    ) -> str:
        try:
            stats = bank.stats(subject=subject, by=by, topic=topic, since=since, until=until)
        except (BankMissing, sqlite3.Error):
            logger.warning("读取题库统计失败", exc_info=True)
            return NO_BANK
        return stats_text(stats, subject=subject, by=by, topic=topic, since=since, until=until)

    @agent.tool_plain(name="search_questions", description=SEARCH_QUESTIONS_DESCRIPTION)
    def search_questions(
        subject: BankSubject | None = None,
        year: Annotated[int | None, Field(description="年份，如 2019")] = None,
        kind: Annotated[str | None, Field(description="题型，如 single、multiple、choice")] = None,
        topic: Annotated[str | None, Field(description="考点名")] = None,
        query: Annotated[str | None, Field(description="题干里的关键词")] = None,
        limit: Annotated[int, Field(ge=1, le=MAX_SEARCH)] = 5,
    ) -> str:
        try:
            found, total = bank.find(
                subject=subject, year=year, kind=kind, topic=topic, query=query, limit=limit
            )
        except (BankMissing, sqlite3.Error):
            logger.warning("搜索题库失败", exc_info=True)
            return NO_BANK
        return search_text(found, total)

    @agent.tool_plain(name=ASK_BANK_QUESTION, description=ASK_BANK_QUESTION_DESCRIPTION, retries=2)
    def ask_bank_question(item: BankQuestionInput) -> str:
        reason = check_askable(bank_exercises.lookup(bank, item.question_id))
        if reason is not None:
            raise ModelRetry(reason)
        raise CallDeferred

    if embedder is None:
        return

    @agent.tool_plain(name="semantic_search", description=SEMANTIC_SEARCH_DESCRIPTION)
    async def semantic_search(
        query: Annotated[str, Field(description="用一句话描述要找的题")],
        subject: BankSubject | None = None,
        limit: Annotated[int, Field(ge=1, le=MAX_SEARCH)] = 5,
    ) -> str:
        try:
            result = await embeddings.search(
                bank,
                embedder,
                query,
                subject=subject,
                limit=limit,
                query_instruction=query_instruction,
            )
        except (BankMissing, sqlite3.Error):
            logger.warning("语义检索失败", exc_info=True)
            return NO_BANK
        top = result.hits[0].score if result.hits else 0.0
        # 把 RRF 分换算成 1.00 顶格的相对分：模型读到 0.02 这种绝对值没法判断好坏。
        hits = [(hit.question, hit.score / top if top else 0.0) for hit in result.hits]
        return semantic_search_text(hits, result.total)


def _register_plan_tool(agent: TutorAgent, plan: PlanStore) -> None:
    @agent.tool(name="set_plan", description=SET_PLAN_DESCRIPTION)
    def set_plan(
        ctx: RunContext[TutorDeps],
        items: Annotated[list[PlanEntry], Field(max_length=MAX_PLAN_ITEMS)],
    ) -> str:
        today = today_of(ctx.deps.local_time if ctx.deps else None)
        first, last = (
            today - timedelta(days=PLAN_DAYS_BEFORE),
            today + timedelta(days=PLAN_DAYS_AFTER),
        )
        for number, item in enumerate(items, 1):
            if not first.isoformat() <= item.day <= last.isoformat():
                raise ModelRetry(
                    f"第 {number} 项的日期 {item.day} 不在 {first} 到 {last} 之间，今天是 {today}。"
                )
        try:
            plan.replace_open([(item.day, item.text) for item in items])
        except (sqlite3.Error, OSError):
            logger.warning("写入学习计划失败", exc_info=True)
            return "这次没能保存计划，请继续回答。"
        return f"已排好 {len(items)} 项。"


def register_tools(
    agent: TutorAgent,
    *,
    vision: bool,
    memory: MemoryStore | None,
    learning: LearningStore | None,
    plan: PlanStore | None = None,
    bank: BankStore | None = None,
    embedder: Embedder | None = None,
    embedding_query_instruction: str | None = None,
) -> None:
    """出题、询问、展示图形和导图总是有；看画板要模型能看图；记忆和画像的工具要开了记忆；
    真题工具要配了题库，按语义找题还要配了嵌入服务。"""

    @agent.tool_plain(name=SHOW_VISUAL, description=SHOW_VISUAL_DESCRIPTION, retries=2)
    def show_visual(visual: VisualInput) -> str:
        return "已展示给学生。接着用文字点一句看点。"

    @agent.tool_plain(name=SHOW_MINDMAP, description=SHOW_MINDMAP_DESCRIPTION, retries=2)
    def show_mindmap(mindmap: MindmapInput) -> str:
        return "已展示给学生。用一句话点出主线。"

    _register_external_tools(agent, learning, vision)
    if memory is not None:
        _register_memory_tools(agent, memory)
    if learning is not None:
        _register_profile_tool(agent, learning)
    if plan is not None:
        _register_plan_tool(agent, plan)
    if bank is not None:
        _register_bank_tools(agent, bank, embedder, embedding_query_instruction)
