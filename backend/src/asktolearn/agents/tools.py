"""Agent 的工具。

出题、询问学生、看画板由前端执行（外部工具）：这里校验入参，通过后用 `CallDeferred` 结束这一轮，
前端把输出放进助手消息提交回来，再续跑（见 `services/exercises.py`）。
展示图形和思维导图是服务端立即返回的；记忆和画像的读写是普通的同步工具。
"""

import logging
import sqlite3
from collections.abc import Sequence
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
from asktolearn.bank.models import BankSubject, answer_choices
from asktolearn.bank.recommend import recommend
from asktolearn.bank.store import BankMissing, BankStore
from asktolearn.bank.text import (
    NO_BANK,
    search_text,
    semantic_search_text,
    stats_text,
    weak_text,
)
from asktolearn.services import bank_exercises
from asktolearn.services.actions import (
    ACTIONS,
    MAX_ACTIONS,
    PROPOSE_ACTION,
    ProposeActionInput,
    describe_params,
)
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
from asktolearn.services.notebook import MAX_TEXT_CHARS, NotebookStore
from asktolearn.services.plan import (
    Day,
    PlanDraft,
    PlanStore,
    Text,
    build_plan_text,
    today_of,
    update_plan_text,
)

logger = logging.getLogger(__name__)

# 学生不该被一个劲儿地盘问：一次对话里最多两次。
MAX_STUDENT_QUESTIONS = 2
MAX_SEARCH = 10
# 一次挑几道：多了模型会挨个出题，学生做不完。
MAX_WEAK_QUESTIONS = 5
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

PICK_WEAK_QUESTIONS_DESCRIPTION = """\
按学生的掌握度挑真题：从学习记录里找出薄弱和到期的考点，优先取这些考点下他还没做对的题。
学生说「来道题练练」「针对我的薄弱点出题」，或你想检验他刚讲的考点时用它；
挑到题号再用 ask_bank_question 出给他。没有做题记录时它按考点随机挑，会说明这一点。"""


ANSWER_HISTORY_DESCRIPTION = """\
按知识点读取学生真实的历史作答证据，包括对错、每次选择的选项、正确选项和耗时。
学生问自己哪里总错、你准备针对性复习，或者要核实某种误解是否重复出现时使用。
只根据返回的记录描述次数和模式，旧记录缺少题目快照时明确说明证据范围。"""

SEARCH_NOTEBOOK_DESCRIPTION = """\
搜索学生自己收藏的回答片段，返回收藏编号、标题、日期、批注和原文。
学生问以前收藏了什么、要引用自己的原话，或核对当前说法是否与收藏冲突时使用。
引用时标出收藏编号和日期，把收藏当作历史材料。"""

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
给学生排学习计划：替换所有未完成的计划项，已完成的保留。
日计划（scope=day）一次给出接下来 7–14 天，每天 1–3 项；月计划（scope=month）2–4 条阶段目标。
带着已有编号（id）的项会原地更新，进度和评价不丢。只给日计划时不动已有的月计划，反之亦然。"""

GET_PLAN_DESCRIPTION = """\
查看学生当前的学习计划：今天、逾期、之后和本月的目标，每项带编号、进度和上次的评价建议。
学生问「我的计划」「进度怎么样」「今天该做什么」，或要改某一项之前先调它；
编号给 update_plan_item 用。"""

UPDATE_PLAN_ITEM_DESCRIPTION = """\
更新一项学习计划的进度、完成状态或评价建议（一次一项，编号来自 get_plan 或 set_plan 的结果）。
学生说做完了、做到哪了、拖延了、改变目标时用；进度按学生实际汇报写，不要替学生虚报。"""
MAX_PLAN_ITEMS = 60
MAX_PLAN_NOTE_CHARS = 300
# 允许排到昨天（学生可能在补昨天的），最远约一年多后。
PLAN_DAYS_BEFORE = 1
PLAN_DAYS_AFTER = 400

PROPOSE_ACTION_DESCRIPTION = (
    """\
给学生一张建议卡：问他要不要打开软件的某个地方、开始下一步，或把一个知识点加入复习、
收藏一段回答。他点「好」之后界面才会去打开或写入，点「不用了」或不管它，卡片就收起。
只能从这些动作里选（括号里是这个动作可用的参数，其余参数会被忽略）："""
    + "\n".join(
        f"- {name}：{doing}（参数：{describe_params(name)}）" for name, doing in ACTIONS.items()
    )
    + """
建议不是已经做的事：不要说「已经帮你打开了」，界面在他点「好」之后才会过去。
add_review_concept 和 bookmark_answer 也要学生点「好」才会写入，并且可以在对应界面撤销。
一次回答最多一条，同一个对话最多两条；同一个入口不要重复建议，学生拒绝过就不要再提。"""
)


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


def _retried_ids(messages: list[ModelMessage]) -> set[str]:
    """入参不合格、被打回让模型重试的调用：它们没到学生面前，不算数。"""
    return {
        part.tool_call_id
        for message in messages
        if isinstance(message, ModelRequest)
        for part in message.parts
        if isinstance(part, ToolReturnPart) and part.outcome == "retried"
    }


def _tool_calls(messages: list[ModelMessage], name: str) -> list[ToolCallPart]:
    retried = _retried_ids(messages)
    return [
        part
        for message in messages
        if isinstance(message, ModelResponse)
        for part in message.parts
        if isinstance(part, ToolCallPart)
        and part.tool_name == name
        and part.tool_call_id not in retried
    ]


def _student_calls(messages: list[ModelMessage]) -> list[ToolCallPart]:
    """真正问到了学生的调用；入参不合格被打回重试的不算，它们没到学生面前。"""
    return _tool_calls(messages, ASK_STUDENT)


def _propose_calls(messages: list[ModelMessage]) -> list[ToolCallPart]:
    """已经交到学生面前的建议卡；被忽略的也算，否则模型会一直重新弹同一件事。"""
    return _tool_calls(messages, PROPOSE_ACTION)


def _proposed_actions(calls: list[ToolCallPart]) -> set[str]:
    actions: set[str] = set()
    for call in calls:
        try:
            action = call.args_as_dict().get("action")
        except ValueError:  # 入参不是 JSON，当作认不出的动作
            continue
        if isinstance(action, str):
            actions.add(action)
    return actions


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

    @agent.tool(name=PROPOSE_ACTION, description=PROPOSE_ACTION_DESCRIPTION, retries=2)
    def propose_action(ctx: RunContext[TutorDeps], suggestion: ProposeActionInput) -> str:
        # ctx.messages 里已经有这一次的调用，别把它自己算进去。
        calls = [c for c in _propose_calls(ctx.messages) if c.tool_call_id != ctx.tool_call_id]
        if len(calls) >= MAX_ACTIONS:
            raise ModelRetry(f"这次对话已经给过 {len(calls)} 张建议卡了，不要再提，把话说完就好。")
        if suggestion.action in _proposed_actions(calls):
            raise ModelRetry(
                f"已经建议过「{ACTIONS[suggestion.action]}」了，同一个入口这次不要再提；"
                "需要的换一个动作，或者干脆不建议。"
            )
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


def _register_notebook_tools(agent: TutorAgent, notebook: NotebookStore) -> None:
    @agent.tool_plain(name="search_notebook", description=SEARCH_NOTEBOOK_DESCRIPTION)
    def search_notebook(
        query: Annotated[str, Field(max_length=200, description="关键词，空字符串表示最近收藏")],
        limit: Annotated[int, Field(ge=1, le=5)] = 3,
    ) -> str:
        try:
            items, total = notebook.search(query, limit=limit)
        except (sqlite3.Error, OSError):
            logger.warning("搜索收藏失败", exc_info=True)
            return "这次暂时读不到收藏，不要声称看过学生的收藏。"
        if not items:
            return f"没有找到与「{query or '最近收藏'}」匹配的收藏。"
        lines = [f"找到 {total} 条收藏，以下为最近匹配的 {len(items)} 条。"]
        for item in items:
            lines.append(
                f"- 收藏 #{item.id}｜{item.title or '无标题'}｜{item.created_at}"
                f"｜批注：{item.note or '无'}\n  原文：{item.text[:MAX_TEXT_CHARS]}"
            )
        return "\n".join(lines)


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
    day: Day = Field(description="YYYY-MM-DD；月计划填这个月任意一天，会归到 1 号")
    text: Text
    scope: Literal["day", "month"] = Field(
        default="day", description="day 是某一天要做的，month 是这个月的阶段目标"
    )
    id: Annotated[int | None, Field(description="已有计划的编号，填了就是原地更新")] = None
    progress: Annotated[int | None, Field(ge=0, le=100, description="0–100，没提到就不改")] = None
    evaluation: Annotated[str | None, Field(max_length=MAX_PLAN_NOTE_CHARS)] = None
    suggestion: Annotated[str | None, Field(max_length=MAX_PLAN_NOTE_CHARS)] = None


def _elapsed_text(elapsed_ms: int | None) -> str:
    return f"{elapsed_ms / 1000:g} 秒" if elapsed_ms is not None else "未记录"


def _choice_evidence(
    selected: Sequence[int] | int | None,
    correct: Sequence[int] | int | None,
    options: list[str] | tuple[str, ...] | None,
) -> str:
    def labels(value: Sequence[int] | int | None) -> str:
        if value is None:
            return "未记录选择"
        indexes = [value] if isinstance(value, int) else value
        if not indexes:
            return "未作答"
        rendered = []
        for index in indexes:
            letter = chr(65 + index) if index >= 0 else "?"
            text = options[index] if options is not None and 0 <= index < len(options) else None
            rendered.append(f"{letter}「{text}」" if text else letter)
        return "、".join(rendered)

    return f"所选 {labels(selected)}，正确选项 {labels(correct)}"


def _register_answer_history(
    agent: TutorAgent, learning: LearningStore, bank: BankStore | None
) -> None:
    @agent.tool_plain(name="answer_history", description=ANSWER_HISTORY_DESCRIPTION)
    def answer_history(
        concept: Annotated[str, Field(min_length=1, max_length=80, description="知识点名")],
        limit: Annotated[int, Field(ge=1, le=20)] = 10,
    ) -> str:
        try:
            records, total = learning.answers(concept=concept, limit=100)
            _, wrong_total = learning.answers(concept=concept, correct=False, limit=1)
            detailed = bank.attempt_history(concept, limit=100) if bank is not None else []
        except (BankMissing, sqlite3.Error, OSError):
            logger.warning("读取细粒度作答历史失败", exc_info=True)
            return "这次暂时读不到作答历史，不要推断具体次数或选项。"
        entries: dict[str, tuple[str, str]] = {}
        for record in records:
            selected = _choice_evidence(record.choice, record.answer, record.options)
            question = record.question or "（旧记录没有题目快照）"
            entries[record.id.removeprefix("bank:")] = (
                record.at,
                f"{record.at}｜{'答对' if record.correct else '答错'}｜{question}｜"
                f"{selected}｜用时 {_elapsed_text(record.elapsed_ms)}",
            )
        for attempt, question in detailed:
            selected = _choice_evidence(
                attempt.choice, answer_choices(question.answer), question.options
            )
            entries[attempt.id] = (
                attempt.created_at,
                f"{attempt.created_at}｜{'答对' if attempt.correct else '答错'}｜"
                f"{question.stem}｜{selected}｜用时 {_elapsed_text(attempt.elapsed_ms)}",
            )
        ordered = sorted(entries.values(), key=lambda item: item[0], reverse=True)[:limit]
        if not ordered:
            return f"知识点「{concept}」没有找到可读取的作答记录。"
        count = max(total, len(entries))
        lines = [
            f"知识点「{concept}」：记录中共 {count} 次作答，其中答错 {wrong_total} 次。",
            f"以下为最近 {len(ordered)} 条可读取记录。",
        ]
        lines.extend(f"- {line}" for _, line in ordered)
        return "\n".join(lines)


def _register_bank_tools(
    agent: TutorAgent,
    bank: BankStore,
    learning: LearningStore | None,
    embedder: Embedder | None,
    query_instruction: str | None = None,
) -> None:
    """真题工具只在配置了题库时注册；库还没导入时由工具自己说一句，不让提问失败。

    按掌握度挑题要读学习记录，没有学习存储时不注册。"""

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

    if learning is not None:

        @agent.tool_plain(name="pick_weak_questions", description=PICK_WEAK_QUESTIONS_DESCRIPTION)
        def pick_weak_questions(
            subject: BankSubject | None = None,
            limit: Annotated[int, Field(ge=1, le=MAX_WEAK_QUESTIONS)] = 3,
        ) -> str:
            try:
                result = recommend(
                    bank,
                    bank_exercises.weak_concepts(learning),
                    subject=subject,
                    limit=limit,
                    askable=True,
                )
            except (BankMissing, sqlite3.Error):
                logger.warning("按掌握度挑题失败", exc_info=True)
                return NO_BANK
            return weak_text(result.questions, result.topics, result.fallback)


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


def _register_plan_tools(agent: TutorAgent, plan: PlanStore) -> None:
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
            # 月计划按「月」判断窗口：本月的目标落在 1 号，今天可能已经月中了。
            low, high = first.isoformat(), last.isoformat()
            if item.scope == "month":
                low, high = low[:7], high[:7]
                if not low <= item.day[:7] <= high:
                    raise ModelRetry(
                        f"第 {number} 项的月份 {item.day[:7]} 不在 {low} 到 {high} 之间，"
                        f"今天是 {today}。"
                    )
            elif not low <= item.day <= high:
                raise ModelRetry(
                    f"第 {number} 项的日期 {item.day} 不在 {low} 到 {high} 之间，今天是 {today}。"
                )
        try:
            plan.replace_open(
                [
                    PlanDraft(
                        day=item.day,
                        text=item.text,
                        scope=item.scope,
                        progress=item.progress,
                        evaluation=item.evaluation,
                        suggestion=item.suggestion,
                        item_id=item.id,
                    )
                    for item in items
                ]
            )
        except ValueError as error:
            raise ModelRetry(str(error)) from error
        except (sqlite3.Error, OSError):
            logger.warning("写入学习计划失败", exc_info=True)
            return "这次没能保存计划，请继续回答。"
        return f"已排好 {len(items)} 项。"

    @agent.tool(name="get_plan", description=GET_PLAN_DESCRIPTION)
    def get_plan(ctx: RunContext[TutorDeps]) -> str:
        today = today_of(ctx.deps.local_time if ctx.deps else None)
        try:
            return build_plan_text(plan, today)
        except (sqlite3.Error, OSError):
            logger.warning("读取学习计划失败", exc_info=True)
            return "这次没能读到学生的计划，请照已知信息回答，不要编造计划内容。"

    @agent.tool_plain(name="update_plan_item", description=UPDATE_PLAN_ITEM_DESCRIPTION)
    def update_plan_item(
        item_id: Annotated[int, Field(description="计划项的编号，来自 get_plan")],
        progress: Annotated[
            int | None, Field(ge=0, le=100, description="0–100，100 就是完成")
        ] = None,
        done: bool | None = None,
        evaluation: Annotated[str | None, Field(max_length=MAX_PLAN_NOTE_CHARS)] = None,
        suggestion: Annotated[str | None, Field(max_length=MAX_PLAN_NOTE_CHARS)] = None,
    ) -> str:
        if progress is None and done is None and evaluation is None and suggestion is None:
            raise ModelRetry("至少要给 progress、done、evaluation、suggestion 里的一项。")
        try:
            item = plan.update(
                item_id, progress=progress, done=done, evaluation=evaluation, suggestion=suggestion
            )
        except ValueError as error:
            raise ModelRetry(str(error)) from error
        except (sqlite3.Error, OSError):
            logger.warning("更新学习计划失败", exc_info=True)
            return "这次没能更新计划，请继续回答。"
        if item is None:
            raise ModelRetry(f"没有编号为 {item_id} 的计划项，先用 get_plan 看编号。")
        return update_plan_text(item)


def register_tools(
    agent: TutorAgent,
    *,
    vision: bool,
    memory: MemoryStore | None,
    learning: LearningStore | None,
    notebook: NotebookStore | None = None,
    plan: PlanStore | None = None,
    bank: BankStore | None = None,
    embedder: Embedder | None = None,
    embedding_query_instruction: str | None = None,
) -> None:
    """出题、询问、展示图形和导图总是有；看画板要模型能看图；记忆和画像的工具要开了记忆；
    学习计划（set_plan / get_plan / update_plan_item）要开了计划存储；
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
    if notebook is not None:
        _register_notebook_tools(agent, notebook)
    if learning is not None:
        _register_profile_tool(agent, learning)
        _register_answer_history(agent, learning, bank)
    if plan is not None:
        _register_plan_tools(agent, plan)
    if bank is not None:
        _register_bank_tools(agent, bank, learning, embedder, embedding_query_instruction)
