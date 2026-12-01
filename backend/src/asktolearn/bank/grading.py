"""非选择题批改：先有评分表，再按评分表逐步骤给分。

批改发生在响应头之前（学生在等结果），所以全程有超时；模型输出要严格校验
（总分、步骤分之和、批注坐标），一次不合格重试一遍，再不合格就报错——半份批改比没有更糟。
评分表生成失败不算错：按参考答案的要点均分顶上去，学生照样能拿到批改。
"""

import asyncio
import logging
import re
import time
from collections.abc import Callable, Sequence
from typing import Literal, Self, TypeVar

from pydantic import BaseModel, Field, model_validator
from pydantic_ai import Agent, BinaryContent, ModelSettings
from pydantic_ai.models import Model

from asktolearn.bank.models import Question, SectionRow, as_str
from asktolearn.services import fsrs

logger = logging.getLogger(__name__)

GRADE_TIMEOUT = 45.0
GRADE_MIN_INTERVAL = 10.0
MAX_ANSWER_IMAGE_BYTES = 8 * 1024 * 1024
MAX_QUESTION_IMAGES = 2
# 题目没有分值（个别导入的题）时按这个总分给分。
DEFAULT_SCORE = 10.0
# 分数和坐标是按小数笔算的，留一点浮点余量。
TOLERANCE = 0.011

RUBRIC_INSTRUCTIONS = """\
你在为一道考研主观题制定评分表，参考答案和总分见下。
- 3–6 个步骤，按解题顺序排（理解题意、方法、关键步骤、结论）。
- 每一步的 max 是这一步的满分，所有步骤的 max 之和必须等于题目总分。
- criteria 写清这一步写成什么样才给分（不超过 60 字），要能照着打分。
- notes 写一句批改时要注意的地方（等价解法、常见错误），没有就留空。
"""

GRADING_INSTRUCTIONS = """\
你在批改考研主观题。按给定的评分表逐步骤给分，评语写给学生本人看。
- 先肯定做对的部分，再指出第一处错误（从前往后数的那一处，不是最严重的）。
- 每一步得分不超过这一步的满分，所有步骤加起来不超过总分。
- 解法不同但等价、依据成立的照样给分；只有结果和依据确实不成立才扣分。
- 证据不足（看不清、没写完、题目没给必要信息）就直说，不要猜学生想写什么。
- errors 只列确实出错的地方，type 用 concept / method / calculation / reading，evidence 写错在哪。
- comments 是给学生答案图片准备的批注；有图时带 0–1 的归一化坐标框（x、y、w、h），没有图就只写文字。
- summary 一两句话说明这次作答的水平，中文，不超过 100 字。
"""

_SPLIT = re.compile(r"[。；;\n]+")


class GradeUnavailable(Exception):
    """批改没能完成（模型两次都不给合格结果）。接口把它翻成 503。"""


class RubricStep(BaseModel):
    title: str = Field(min_length=1, max_length=60)
    max: float = Field(gt=0, le=500)
    criteria: str = Field(min_length=1, max_length=300)


class Rubric(BaseModel):
    """评分表：步骤、每步满分、总分。步骤之和必须等于总分，批改时服务端按它校验。"""

    steps: list[RubricStep] = Field(min_length=1, max_length=8)
    total: float = Field(gt=0, le=500)
    notes: str = Field(default="", max_length=500)

    @model_validator(mode="after")
    def _sums_to_total(self) -> Self:
        if abs(sum(step.max for step in self.steps) - self.total) > TOLERANCE:
            raise ValueError("各步骤满分之和必须等于总分")
        return self


class _GeneratedRubric(BaseModel):
    steps: list[RubricStep] = Field(min_length=3, max_length=6)
    notes: str = Field(default="", max_length=500)


class StepScore(BaseModel):
    title: str = Field(min_length=1, max_length=60)
    score: float = Field(ge=0)
    comment: str = Field(default="", max_length=500)


class Comment(BaseModel):
    text: str = Field(min_length=1, max_length=500)
    x: float | None = None
    y: float | None = None
    w: float | None = None
    h: float | None = None


class GradeError(BaseModel):
    type: Literal["concept", "method", "calculation", "reading"]
    evidence: str = Field(min_length=1, max_length=600)


class _RawGrade(BaseModel):
    score: float
    steps: list[StepScore]
    comments: list[Comment] = []
    errors: list[GradeError] = []
    summary: str = Field(min_length=1, max_length=1000)


class Graded(BaseModel):
    score: float
    max_score: float
    steps: list[StepScore]
    comments: list[Comment] = []
    errors: list[GradeError] = []
    summary: str


class QuestionLimiter:
    """同一道题两次批改至少隔 `interval` 秒；不同的题互不影响。

    学生连批两道题是正常的，但同一个题刚批完又批一遍多半是连点。
    """

    def __init__(self, interval: float, clock: Callable[[], float] = time.monotonic) -> None:
        self._interval = interval
        self._clock = clock
        self._last: dict[str, float] = {}

    def allow(self, key: str) -> bool:
        now = self._clock()
        last = self._last.get(key)
        if last is not None and now - last < self._interval:
            return False
        self._last[key] = now
        return True


def max_score(question: Question) -> float:
    return question.score if question.score and question.score > 0 else DEFAULT_SCORE


def reference_answer(question: Question) -> str:
    """参考答案的正文；没有就用解析顶，都写成一段话。"""
    text = as_str(question.answer.get("text"))
    if text.strip():
        return text.strip()
    for fallback in (question.solution, question.explanation):
        if fallback and fallback.strip():
            return fallback.strip()
    return "（这道题没有参考答案）"


def fallback_rubric(question: Question) -> Rubric:
    """模型出不来评分表时按参考答案的要点均分：粗一点也好过没有。"""
    total = max_score(question)
    points = [part.strip() for part in _SPLIT.split(reference_answer(question)) if part.strip()]
    points = (points or ["参考答案的要点"])[:4]
    share = round(total / len(points), 2)
    steps = [
        RubricStep(title=f"要点 {index + 1}", max=share, criteria=f"答出：{point[:80]}")
        for index, point in enumerate(points)
    ]
    # 除不尽的零头都给第一步，步骤和照样是总分。
    steps[0] = steps[0].model_copy(update={"max": round(total - share * (len(steps) - 1), 2)})
    return Rubric(steps=steps, total=total, notes="按参考答案的要点均分（自动生成的评分表）")


def outcome(score: float, total: float) -> tuple[bool, fsrs.Rating]:
    """按得分率定档：0.8 以上算掌握、0.5–0.8 算吃力、再低算没掌握。"""
    ratio = score / total if total > 0 else 0.0
    if ratio >= 0.8:
        return True, fsrs.Rating.GOOD
    if ratio >= 0.5:
        return True, fsrs.Rating.HARD
    return False, fsrs.Rating.AGAIN


def _question_text(question: Question, section: SectionRow | None) -> str:
    lines = [
        f"科目：{question.subject}　年份：{question.year}　题号：第 {question.number} 题",
        f"题型：{question.kind}　题目总分：{max_score(question):g} 分",
        f"【题干】\n{question.stem}",
    ]
    if section is not None and section.material:
        lines.append(f"【材料】\n{section.material}")
    if section is not None and section.instructions:
        lines.append(f"【作答要求】\n{section.instructions}")
    if question.images:
        lines.append("【题目附图】见随附的图片：" + "、".join(question.images))
    return "\n".join(lines)


def _rubric_text(rubric: Rubric) -> str:
    lines = [f"总分 {rubric.total:g} 分，评分表："]
    lines.extend(
        f"{index}. {step.title}（满分 {step.max:g} 分）：{step.criteria}"
        for index, step in enumerate(rubric.steps, start=1)
    )
    if rubric.notes:
        lines.append(f"批改注意：{rubric.notes}")
    return "\n".join(lines)


def _normalize(raw: _RawGrade, total: float) -> Graded:
    """服务端夹取分数、校验步骤和与坐标；越界抛 `ValueError`（当作这次批改不合格）。"""
    if not raw.steps:
        raise ValueError("没有按步骤给分")
    step_sum = sum(step.score for step in raw.steps)
    if step_sum > total + TOLERANCE:
        raise ValueError(f"步骤分之和 {step_sum:g} 超过总分 {total:g}")
    for comment in raw.comments:
        box = [value for value in (comment.x, comment.y, comment.w, comment.h) if value is not None]
        if any(not 0 <= value <= 1 for value in box):
            raise ValueError("批注坐标必须在 0–1 之间")
        if (
            comment.x is not None
            and comment.w is not None
            and comment.x + comment.w > 1 + TOLERANCE
        ):
            raise ValueError("批注框超出了答案图片")
        if (
            comment.y is not None
            and comment.h is not None
            and comment.y + comment.h > 1 + TOLERANCE
        ):
            raise ValueError("批注框超出了答案图片")
    return Graded(
        score=min(max(raw.score, 0.0), total),
        max_score=total,
        steps=raw.steps,
        comments=raw.comments,
        errors=raw.errors,
        summary=raw.summary,
    )


_Output = TypeVar("_Output", bound=BaseModel)


async def _ask(
    model: Model | str | None,
    output_type: type[_Output],
    instructions: str,
    prompt: list[str | BinaryContent],
    model_settings: ModelSettings | None,
) -> _Output:
    agent: Agent[None, _Output] = Agent(model, output_type=output_type, instructions=instructions)
    result = await agent.run(prompt, model_settings=model_settings)
    return result.output


async def generate_rubric(
    *,
    model: Model | str | None,
    question: Question,
    section: SectionRow | None,
    model_settings: ModelSettings | None = None,
) -> Rubric | None:
    """让模型按参考答案出评分表；失败、超时、不合格都返回 None，由调用方兜底。"""
    prompt = f"{_question_text(question, section)}\n【参考答案】\n{reference_answer(question)}"
    for attempt in (1, 2):
        try:
            generated = await _ask(
                model, _GeneratedRubric, RUBRIC_INSTRUCTIONS, [prompt], model_settings
            )
            return _scaled(question, generated)
        except Exception as error:  # 模型报错、超时、输出校验不过：再试一次
            logger.warning("第 %d 次生成评分表没成功：%s", attempt, error)
    return None


def _scaled(question: Question, generated: _GeneratedRubric) -> Rubric:
    """模型分的步骤分值不一定正好等于题目分值，按比例缩放到总分。"""
    total = max_score(question)
    scale = total / sum(step.max for step in generated.steps)
    steps = [
        RubricStep(title=step.title, max=round(step.max * scale, 2), criteria=step.criteria)
        for step in generated.steps
    ]
    # 四舍五入的零头给第一步，步骤之和仍要正好等于总分。
    steps[0] = steps[0].model_copy(
        update={"max": round(steps[0].max + total - sum(step.max for step in steps), 2)}
    )
    return Rubric(steps=steps, total=total, notes=generated.notes)


async def grade(
    *,
    model: Model | str | None,
    question: Question,
    section: SectionRow | None,
    rubric: Rubric,
    text: str | None,
    image: BinaryContent | None = None,
    question_images: Sequence[BinaryContent] = (),
    model_settings: ModelSettings | None = None,
) -> Graded:
    """按评分表批改一份作答；两次都不合格抛 `GradeUnavailable`。"""
    total = rubric.total
    prompt: list[str | BinaryContent] = [
        "\n".join(
            (
                _question_text(question, section),
                f"【参考答案】\n{reference_answer(question)}",
                _rubric_text(rubric),
                f"【学生作答】\n{text.strip() if text and text.strip() else '（学生只交了图片）'}",
            )
        ),
        *question_images,
    ]
    if image is not None:
        prompt.append(image)
    for attempt in (1, 2):
        try:
            raw = await _ask(model, _RawGrade, GRADING_INSTRUCTIONS, prompt, model_settings)
            return _normalize(raw, total)
        except asyncio.CancelledError:
            raise
        except Exception as error:  # 模型报错、输出校验不过：再试一次
            logger.warning("第 %d 次批改没成功：%s", attempt, error)
    raise GradeUnavailable("批改没有给出合格的结果，请稍后再试")
