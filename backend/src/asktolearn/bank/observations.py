"""模拟考试的行为观察：收集到的作答过程数据 + 批改结果 → 一段给画像用的观察。

观察只基于学生自己的行为数据（停留、首次作答、改动、画板用量、得分），不推测性格；
生成后存进考试（成绩页展示），并追加一条记忆，让之后的对话和学习分析能用上。
"""

from __future__ import annotations

import logging
from typing import Any, cast

from pydantic import BaseModel, ConfigDict, Field, model_validator
from pydantic_ai import BinaryContent, ModelSettings
from pydantic_ai.models import Model

from asktolearn.bank.exam_store import ExamAnswer, ExamQuestion, ExamRow, QuestionKey
from asktolearn.bank.models import SUBJECTS, is_choice
from asktolearn.bank.text import letters
from asktolearn.services.llm import run_once

logger = logging.getLogger(__name__)

MAX_MS = 24 * 60 * 60 * 1000
OBSERVATION_TIMEOUT = 30.0


class ObservationUnavailable(Exception):
    """模型报错、超时或返回空文本；接口翻成 503。"""


class ChoiceChange(BaseModel):
    model_config = ConfigDict(extra="forbid")

    at_ms: int = Field(ge=0, le=MAX_MS)
    choice: int | list[int] | None = None


class TextChange(BaseModel):
    model_config = ConfigDict(extra="forbid")

    at_ms: int = Field(ge=0, le=MAX_MS)
    length: int = Field(ge=0, le=100_000)
    # 改到这里时的内容（前端按保存节奏截断），观察据此看学生怎么改答案。
    text: str | None = Field(default=None, max_length=300)


class ExamBehavior(BaseModel):
    """前端上报的一道题的作答行为；只存数字和选择，不存学生写的文字。"""

    model_config = ConfigDict(extra="forbid")

    # 这一题总共在前台停留了多久。
    view_ms: int = Field(default=0, ge=0, le=MAX_MS)
    # 第一次动笔（选项或文字）距看到题目的时间。
    first_input_ms: int | None = Field(default=None, ge=0, le=MAX_MS)
    # 第一次动笔到最后一次动笔之间的时间。
    input_ms: int = Field(default=0, ge=0, le=MAX_MS)
    # 作答改动的总次数（选项 + 文字 + 图片）。
    edits: int = Field(default=0, ge=0, le=10_000)
    choice_changes: list[ChoiceChange] = []
    # 每次文字变化只记长度，不记内容。
    text_changes: list[TextChange] = []
    # 离开当前题（切到别的题、切出窗口）的次数。
    focus_away: int = Field(default=0, ge=0, le=1000)
    board_used: bool = False
    board_strokes: int = Field(default=0, ge=0, le=100_000)
    board_ms: int = Field(default=0, ge=0, le=MAX_MS)

    @model_validator(mode="after")
    def _trim(self) -> ExamBehavior:
        """轨迹只留最近的几次：前端卡住或重复上报也不会让一条记录无限长。"""
        if len(self.choice_changes) > 100:
            self.choice_changes = self.choice_changes[-100:]
        if len(self.text_changes) > 200:
            self.text_changes = self.text_changes[-200:]
        return self


class ExamObservationView(BaseModel):
    text: str
    generated_at: str


OBSERVATION_INSTRUCTIONS = """\
你在看一份模拟考试的过程数据：每题停留多久、第一次作答在什么时候、改过几次、
选项怎么变、文字写了多长、有没有用草稿画板、最后得分多少。

写一段 150–300 字的中文“学习行为观察”，用来帮助学生了解自己的做题习惯，也供之后的
学习分析参考。只根据数据说话，不推测性格、不编造没有发生的操作。可以关注：
- 时间分配：哪类题停留明显更久，是否卡在里；
- 作答策略：先空着、反复改、最后才写、选择题改答案；
- 画板：哪些题用了草稿、画得多不多；
- 正确率与用时的关系（快的对/慢的错等）；
- 最后给 1–2 条具体、可执行的建议。

不要复述分数表，不要用“你可能是一个……”这类性格判断。只输出观察正文。
"""


def _seconds(value: int | None) -> str:
    if value is None:
        return "未记录"
    return f"{value / 1000:.0f} 秒"


def _int_choices(raw: object) -> list[int]:
    if not isinstance(raw, list):
        return []
    return [int(item) for item in cast(list[Any], raw) if isinstance(item, int)]


def _describe_question(
    question: ExamQuestion,
    answer: ExamAnswer,
    key: QuestionKey | None,
    behavior: ExamBehavior | None,
) -> str:
    outcome = "未批改"
    if answer.correct is not None:
        outcome = "答对" if answer.correct else "答错"
    elif answer.score is not None:
        outcome = f"得分 {answer.score:g} / {question.score:g}"
    lines = [f"第 {question.number} 题（{question.kind}，{question.score:g} 分，{outcome}）"]
    if is_choice(question.kind):
        if answer.choice is None:
            given = "未作答"
        else:
            chosen = answer.choice if isinstance(answer.choice, list) else [answer.choice]
            given = letters(chosen) or "未作答"
        reference = ""
        if key is not None:
            picked = _int_choices(key.answer.get("choices"))
            if picked:
                reference = f"，参考答案 {letters(picked)}"
        lines.append(f"- 作答：{given}{reference}")
    elif answer.text:
        lines.append(f"- 文字作答：{len(answer.text)} 字")
    elif answer.image_path:
        lines.append("- 只交了图片")
    else:
        lines.append("- 未作答")
    lines.append(f"- 用时 {_seconds(answer.elapsed_ms)}")
    if behavior is not None:
        lines.append(
            f"- 停留 {_seconds(behavior.view_ms)}，首次作答 {_seconds(behavior.first_input_ms)}，"
            f"改动 {behavior.edits} 次，离开 {behavior.focus_away} 次"
        )
        if behavior.choice_changes:
            trail: list[str] = []
            for change in behavior.choice_changes[-8:]:
                if change.choice is None:
                    trail.append("清空")
                else:
                    indices = change.choice if isinstance(change.choice, list) else [change.choice]
                    trail.append(letters(indices) or "清空")
            lines.append(f"- 选项变化：{' → '.join(trail)}")
        if behavior.text_changes:
            lengths = "、".join(str(change.length) for change in behavior.text_changes[-6:])
            lines.append(f"- 文字长度变化：{lengths} 字")
            excerpts = [change for change in behavior.text_changes[-3:] if change.text]
            for change in excerpts:
                text = change.text or ""
                if len(text) > 120:
                    text = text[:120] + "…"
                lines.append(f"  - 约 {_seconds(change.at_ms)} 时（{change.length} 字）：{text}")
        if behavior.board_used:
            lines.append(
                f"- 草稿画板：{behavior.board_strokes} 笔，约 {_seconds(behavior.board_ms)}"
            )
    return "\n".join(lines)


def build_prompt(
    exam: ExamRow,
    questions: list[ExamQuestion],
    answers: dict[str, ExamAnswer],
    keys: dict[str, QuestionKey],
) -> str:
    """把一场考试压缩成观察提示词；没有行为记录时只按用时和得分描述。"""
    subject = SUBJECTS.get(exam.subject, exam.subject)
    total_time = sum(
        answer.elapsed_ms or 0 for answer in answers.values() if answer.elapsed_ms is not None
    )
    changed = sum(
        1
        for answer in answers.values()
        if answer.observation and int(answer.observation.get("edits", 0)) > 1
    )
    board_used = sum(
        1
        for answer in answers.values()
        if answer.observation and answer.observation.get("board_used")
    )
    lines = [
        f"考试：{exam.title}（{subject}），总分 {exam.total_score:g}，"
        f"得分 {exam.score if exam.score is not None else '未批完'}，"
        f"共 {len(questions)} 题，记录到的作答总用时约 {_seconds(total_time)}。",
        f"改动过答案的题：{changed} 道；用过草稿画板的题：{board_used} 道。",
        "",
        "逐题数据：",
    ]
    for question in questions:
        answer = answers.get(question.id)
        if answer is None:
            continue
        try:
            behavior = (
                ExamBehavior.model_validate(answer.observation)
                if answer.observation is not None
                else None
            )
        except ValueError:
            behavior = None
        lines.append(_describe_question(question, answer, keys.get(question.id), behavior))
    unanswered = [question for question in questions if question.id not in answers]
    if unanswered:
        numbers = ", ".join(str(question.number) for question in unanswered[:10])
        lines.append(f"完全没作答的题：{len(unanswered)} 道（题号 {numbers}）。")
    return "\n".join(lines)


async def generate(
    model: Model | str | None,
    prompt: str,
    model_settings: ModelSettings | None,
    *,
    board_image: BinaryContent | None = None,
) -> str:
    """让模型写一段行为观察；模型报错、超时、空回复都抛 `ObservationUnavailable`。"""
    content: list[str | BinaryContent] = [prompt]
    if board_image is not None:
        content.append("学生的草稿画板截图（最后一屏的笔迹）：")
        content.append(board_image)
    try:
        text = await run_once(
            model,
            instructions=OBSERVATION_INSTRUCTIONS,
            prompt=content,
            model_settings=model_settings,
            max_wait=OBSERVATION_TIMEOUT,
        )
    except Exception as error:  # 超时、网关错误都按不可用处理
        logger.warning("生成考试观察失败", exc_info=error)
        raise ObservationUnavailable("没能生成行为观察，请稍后再试") from error
    text = text.strip()
    if not text:
        raise ObservationUnavailable("没能生成行为观察，请稍后再试")
    return text


def memory_note(title: str, text: str) -> str:
    """写进长期记忆的短句；记忆一条最多 500 字，前缀和正文一起裁。"""
    prefix = f"模拟考试观察（{title}）："
    room = max(0, 480 - len(prefix))
    return f"{prefix}{text[:room]}"


def as_view(observation: dict[str, Any] | None) -> ExamObservationView | None:
    if not observation:
        return None
    text = observation.get("text")
    generated_at = observation.get("generated_at")
    if not isinstance(text, str) or not isinstance(generated_at, str):
        return None
    return ExamObservationView(text=text, generated_at=generated_at)
