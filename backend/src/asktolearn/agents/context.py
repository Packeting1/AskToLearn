"""Agent 的类型，以及前端随每次请求带来的环境信息（界面、作答、学习状态、画板、文件等）。"""

import logging
from datetime import UTC, datetime
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, Field, ValidationError
from pydantic_ai import Agent, DeferredToolRequests

logger = logging.getLogger(__name__)


class BoardState(BaseModel):
    strokes: int = Field(ge=0, le=1_000_000)
    updated_at: AwareDatetime | None = None


class FileState(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    page: int | None = Field(default=None, ge=1, le=100_000)


class ViewState(BaseModel):
    """学生此刻在哪个面板；题号和考试号只是标识，不包含题目内容。"""

    screen: Literal[
        "chat", "bank", "learning", "notebook", "profile", "settings", "reader", "exam"
    ]
    tab: str | None = Field(default=None, max_length=20)
    question_id: str | None = Field(default=None, max_length=80)
    exam_id: str | None = Field(default=None, max_length=80)


class QuizState(BaseModel):
    concept: str | None = Field(default=None, max_length=30)
    answered: bool = False
    result: Literal["correct", "wrong", "skipped"] | None = None
    attempts: int = Field(default=0, ge=0, le=20)


class LearningState(BaseModel):
    due_count: int = Field(default=0, ge=0)
    weak_topics: list[Annotated[str, Field(max_length=30)]] = Field(
        default_factory=list, max_length=5
    )
    today_done: int = Field(default=0, ge=0)
    today_total: int = Field(default=0, ge=0)
    overdue: int = Field(default=0, ge=0)
    exam_days_left: int | None = Field(default=None, ge=0, le=3650)


class SelectionState(BaseModel):
    text: str = Field(min_length=1, max_length=200)
    source: Literal["chat", "file", "question"]


class ClientContext(BaseModel):
    """未知字段忽略：前端以后加字段，旧后端照常工作。"""

    board: BoardState | None = None
    file: FileState | None = None
    local_time: AwareDatetime | None = None
    # 缺省是标准细度，即提示词里的默认风格。
    detail: Literal["brief", "deep"] | None = None
    view: ViewState | None = None
    quiz: QuizState | None = None
    learning: LearningState | None = None
    selection: SelectionState | None = None


DETAIL_LINES = {
    "brief": "本轮学生要速览：只给结论和一句关键依据，不超过 150 字，不展开步骤、不举例。",
    "deep": (
        "本轮学生要详解：每一步写依据，术语配大白话，先例子后抽象，"
        "可以写长一些，但仍不寒暄、不复述。"
    ),
}


# 每次请求的 deps 就是这份环境信息；请求没带（或带坏了）就是 None。
TutorDeps = ClientContext | None
# 外部工具（出题、询问、看画板）让这一轮以 DeferredToolRequests 结束，等前端交回结果后再续跑。
TutorOutput = str | DeferredToolRequests
TutorAgent = Agent[TutorDeps, TutorOutput]


def parse_client_context(value: object) -> ClientContext | None:
    """校验请求体里的 client_context。环境信息只是提示，坏数据丢掉就行，不能让提问失败。"""
    if value is None:
        return None
    try:
        return ClientContext.model_validate(value)
    except ValidationError as error:
        logger.warning("丢弃格式不对的 client_context：%s", error.error_count())
        return None


SCREEN_LABELS: dict[str, str] = {
    "chat": "对话",
    "bank": "题库",
    "learning": "学习",
    "notebook": "笔记本",
    "profile": "我的",
    "settings": "设置",
    "reader": "阅读",
    "exam": "真题",
}

TAB_LABELS: dict[str, str] = {
    "learning": "学情",
    "mistakes": "错题",
    "plan": "计划",
    "practice": "练习",
    "papers": "试卷",
    "exam": "模拟考",
    "stats": "统计",
}

# 观测信息最多占六行：再多会挤掉题目本身，但文件、画板和本地时间不能被新字段挤没。
MAX_CONTEXT_LINES = 6


def _view_line(context: ClientContext) -> str | None:
    """当前界面和这道题的作答情况；只有空壳的 quiz 不写。"""
    view = context.view
    quiz = context.quiz
    has_quiz = quiz is not None and (
        quiz.concept is not None
        or quiz.answered
        or quiz.result is not None
        or quiz.attempts > 0
    )
    if view is None and not has_quiz:
        return None
    if view is None:
        line = "学生正在做一道题"
    else:
        line = f"学生正在「{SCREEN_LABELS[view.screen]}」面板"
        if view.tab:
            line += f"（{TAB_LABELS.get(view.tab, view.tab)}页签）"
        if view.exam_id:
            line += f"，正在考试 {view.exam_id}"
        if view.question_id:
            line += f"，看题目 {view.question_id}"
    if quiz is not None:
        if quiz.concept:
            line += f"（考点：{quiz.concept}）"
        if quiz.result == "wrong":
            line += (
                f"，这题已经答错 {quiz.attempts} 次" if quiz.attempts > 0 else "，这题答错了"
            )
        elif quiz.result == "correct":
            line += "，这题答对了"
        elif quiz.result == "skipped":
            line += "，这题跳过了"
        elif quiz.answered:
            line += "，这题已经作答"
        elif quiz.attempts > 0:
            line += f"，已经试了 {quiz.attempts} 次"
    return line + "。"


def _learning_line(context: ClientContext) -> str | None:
    learning = context.learning
    if learning is None:
        return None
    parts: list[str] = []
    if learning.today_total > 0:
        today = f"今天计划 {learning.today_total} 项完成 {learning.today_done} 项"
        if learning.overdue > 0:
            today += f"，{learning.overdue} 项逾期"
        parts.append(today)
    elif learning.overdue > 0:
        parts.append(f"{learning.overdue} 项计划逾期")
    if learning.due_count > 0:
        parts.append(f"到期复习 {learning.due_count} 个")
    if learning.weak_topics:
        parts.append(f"薄弱点：{'、'.join(learning.weak_topics)}")
    if learning.exam_days_left == 0:
        parts.append("今天考试")
    elif learning.exam_days_left is not None:
        parts.append(f"距考试 {learning.exam_days_left} 天")
    return "；".join(parts) + "。" if parts else None


def _selection_line(context: ClientContext) -> str | None:
    selection = context.selection
    if selection is None:
        return None
    text = " ".join(selection.text.split())
    return f"学生选中了一段话并问：「{text}」。" if text else None


def describe_context(context: ClientContext | None) -> str | None:
    """写成不超过三行的提示，让模型知道学生此刻在做什么；没有可写的返回 None。"""
    if context is None:
        return None
    # 「几分钟前」按前端自己的时钟算，免得服务器和学生设备的时差让它变成负数。
    now = context.local_time or datetime.now(UTC)
    lines: list[str] = []
    for line in (_view_line(context), _learning_line(context), _selection_line(context)):
        if line:
            lines.append(line)
    # 讲解细度是学生的明确偏好，比画板、文件和时间更不该被挤掉。
    if context.detail is not None:
        lines.append(DETAIL_LINES[context.detail])
    if context.board is not None and context.board.strokes > 0:
        edited = ""
        if context.board.updated_at is not None:
            minutes = max(0, int((now - context.board.updated_at).total_seconds() // 60))
            edited = f"，{minutes} 分钟前改过" if minutes else "，刚刚改过"
        lines.append(f"学生开着画板（{context.board.strokes} 笔{edited}）。")
    if context.file is not None:
        page = f"第 {context.file.page} 页" if context.file.page else ""
        lines.append(f"学生正在读文件《{' '.join(context.file.name.split())}》{page}。")
    if context.local_time is not None:
        lines.append(f"学生本地时间：{context.local_time:%Y-%m-%d %H:%M}。")
    return "\n".join(lines[:MAX_CONTEXT_LINES]) or None
