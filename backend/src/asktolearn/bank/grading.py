"""非选择题批改：先把参考答案拆成采分点清单，再逐点判命中程度，分数由服务端算。

主观题是踩点得分，不是和参考答案越像分越高：模型只判每个采分点 `hit` / `partial` / `miss`，
分数按采分点分值换算，禁止按字面相似度打分。

批改发生在响应头之前（学生在等结果），所以全程有超时；模型输出要严格校验
（采分点编号对得上、批注坐标在 0–1），一次不合格重试一遍，再不合格就报错——半份批改比没有更糟。
评分表生成失败不算错：按参考答案的要点均分顶上去，学生照样能拿到批改。
"""

import asyncio
import logging
import math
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
# 生成评分表的预算（含最多两次尝试）。它只是批改的前置步骤，超时就按要点均分兜底。
RUBRIC_TIMEOUT = 15.0
GRADE_MIN_INTERVAL = 10.0
MAX_ANSWER_IMAGE_BYTES = 8 * 1024 * 1024
MAX_QUESTION_IMAGES = 2
# 题目没有分值（个别导入的题）时按这个总分给分。
DEFAULT_SCORE = 10.0
# 分数和坐标是按小数笔算的，留一点浮点余量。
TOLERANCE = 0.011
# 部分命中给一半，半分向上取到这个倍数。
PARTIAL_ROUND = 0.5

RUBRIC_INSTRUCTIONS = """\
你在为一道考研主观题制定**采分点清单**（随后用来批改，不比对参考答案原文）。
参考答案只是参考：主观题答案不唯一，清单要能让人照着在任意一份答案里找采分点。
- 每个 step 是一个采分点。title 写知识点或论断的名字（不超过 20 字）；criteria 写「答到什么算命中」
  （不超过 60 字），要允许同义改写、口语化、顺序不同和正确的自编例子，不要写参考答案的原文。
- 分值：尽量每条 1–2 分；10 分的题一般 4–8 条，分值大的论述点最多 3 分。
- 四类都要覆盖，不要漏：①基本原理与概念（原理名称 + 它说的内容）；②重要观点与论断
  （领导人表述、史纲的正确评价）；③结合材料的分析（材料里的关键句 → 对应的原理）；
  ④答题结构（分点、条理、总—分—总）——这一类只写一条通用点，给 1–2 分，不要拆成几条。
- 各条 max 之和等于题目总分（系统会按比例换算，尽量写准）。
- notes 写明：参考答案不是唯一答案，等价表述同样得分；大面积照抄材料不额外加分，
  但把材料关键句与原理对应起来可以得分。
"""

GRADING_INSTRUCTIONS = """\
你在批改考研主观题。评分表是一份采分点清单，你只判每个采分点命中到什么程度，分数由系统算。
- 逐个采分点判一次：number 是评分表里的序号，1 到 N 每条都要给，不许合并、跳过或新增。
- hit：意思到了就算。同义改写、口语化、大白话解释、顺序和参考答案不同、只写出正确的原理名称、
  用自己想的正确例子说明，都算 hit。
- partial：只写原理没结合材料；只抄材料没点原理（大面积照抄材料不额外加分，
  但材料里对上了知识点也算 partial）；马原写了相邻的、相关的原理；原理名对但没展开。
- miss：只有答非所问、原理写错并论证相反、政治立场或史实错误才给。禁止按字面相似度判分，
  禁止因为措辞和参考答案不一样判 miss。
- comment 引用考生原话（长的截断），说明为什么这样判。
- errors 只记真正的错误：原理错（concept）、方法或逻辑错（method）、史实或计算错（calculation）、
  看错题（reading）。不要拿「和参考答案不一样」当错误。
- comments 是给学生答案图片的批注；有图时带 0–1 的归一化坐标框（x、y、w、h），没有图就只写文字。
- summary 让学生能自查：命中了几个采分点、最该补哪一条（不超过 100 字）。
"""

_SPLIT = re.compile(r"[。；;\n]+")


class GradeUnavailable(Exception):
    """批改没能完成（模型两次都不给合格结果）。接口把它翻成 503。"""


class RubricStep(BaseModel):
    title: str = Field(min_length=1, max_length=60)
    max: float = Field(gt=0, le=500)
    criteria: str = Field(min_length=1, max_length=300)


class Rubric(BaseModel):
    """采分点清单：每个点的名字、最多给几分、答到什么算命中；各点分值之和等于总分。"""

    steps: list[RubricStep] = Field(min_length=1, max_length=12)
    total: float = Field(gt=0, le=500)
    notes: str = Field(default="", max_length=500)

    @model_validator(mode="after")
    def _sums_to_total(self) -> Self:
        if abs(sum(step.max for step in self.steps) - self.total) > TOLERANCE:
            raise ValueError("各步骤满分之和必须等于总分")
        return self


class _GeneratedRubric(BaseModel):
    steps: list[RubricStep] = Field(min_length=2, max_length=12)
    notes: str = Field(default="", max_length=500)


Verdict = Literal["hit", "partial", "miss"]


class StepScore(BaseModel):
    title: str = Field(min_length=1, max_length=60)
    score: float = Field(ge=0)
    # 前端要显示「得分 / 满分」和命中徽标，所以把采分点的满分和命中程度一起带出去。
    max: float = Field(gt=0)
    verdict: Verdict = "miss"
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


class _PointVerdict(BaseModel):
    """模型只判采分点命中到什么程度，分数由 `point_score` 换算。"""

    number: int = Field(ge=1)
    verdict: Verdict
    comment: str = Field(default="", max_length=500)


class _RawGrade(BaseModel):
    steps: list[_PointVerdict] = Field(min_length=1)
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
    """模型出不来采分点清单时按参考答案的要点均分：粗一点也好过没有。"""
    total = max_score(question)
    points = [part.strip() for part in _SPLIT.split(reference_answer(question)) if part.strip()]
    points = (points or ["参考答案的要点"])[:6]
    share = round(total / len(points), 2)
    steps = [
        RubricStep(title=f"采分点 {index + 1}", max=share, criteria=f"答出：{point[:80]}")
        for index, point in enumerate(points)
    ]
    # 除不尽的零头都给第一步，步骤和照样是总分。
    steps[0] = steps[0].model_copy(update={"max": round(total - share * (len(steps) - 1), 2)})
    notes = (
        "按参考答案的要点均分（自动生成的评分表）：参考答案不是唯一答案，"
        "同义改写、等价表述同样得分。"
    )
    return Rubric(steps=steps, total=total, notes=notes)


def outcome(score: float, total: float) -> tuple[bool, fsrs.Rating]:
    """按得分率定档：0.8 以上算掌握、0.5–0.8 算吃力、再低算没掌握。"""
    ratio = score / total if total > 0 else 0.0
    if ratio >= 0.8:
        return True, fsrs.Rating.GOOD
    if ratio >= 0.5:
        return True, fsrs.Rating.HARD
    return False, fsrs.Rating.AGAIN


def point_score(max_score: float, verdict: Verdict) -> float:
    """一个采分点得几分：命中给满，部分命中给一半，未命中有 0。

    半分按阅卷习惯向上取到 0.5 的整数倍（3 分的点给 1.5、1 分的点给 0.5），但不超过满分。
    """
    if verdict == "hit":
        return max_score
    if verdict == "miss":
        return 0.0
    return min(max_score, math.ceil(round(max_score, 2)) * PARTIAL_ROUND)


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
    lines = [
        f"总分 {rubric.total:g} 分，共 {len(rubric.steps)} 个采分点（序号就是批改输出的 number）："
    ]
    lines.extend(
        f"{index}. {step.title}（最多 {step.max:g} 分）：{step.criteria}"
        for index, step in enumerate(rubric.steps, start=1)
    )
    if rubric.notes:
        lines.append(f"批改注意：{rubric.notes}")
    return "\n".join(lines)


def _check_comments(comments: Sequence[Comment]) -> None:
    """批注坐标是相对答案图片的 0–1 框，越界算这次批改不合格。"""
    for comment in comments:
        box = [value for value in (comment.x, comment.y, comment.w, comment.h) if value is not None]
        if any(not 0 <= value <= 1 for value in box):
            raise ValueError("批注坐标必须在 0–1 之间")
        right = (comment.x or 0) + (comment.w or 0)
        bottom = (comment.y or 0) + (comment.h or 0)
        if right > 1 + TOLERANCE or bottom > 1 + TOLERANCE:
            raise ValueError("批注框超出了答案图片")


def _normalize(raw: _RawGrade, rubric: Rubric) -> Graded:
    """把命中程度换算成分数：每个采分点都要判到，坐标不合格就重来。"""
    verdicts = {item.number: item for item in raw.steps}
    if len(verdicts) != len(raw.steps) or set(verdicts) != set(range(1, len(rubric.steps) + 1)):
        raise ValueError("采分点的编号和评分表对不上")
    _check_comments(raw.comments)
    steps = [
        StepScore(
            title=point.title,
            score=point_score(point.max, verdicts[index].verdict),
            max=point.max,
            verdict=verdicts[index].verdict,
            comment=verdicts[index].comment,
        )
        for index, point in enumerate(rubric.steps, start=1)
    ]
    total = round(sum(step.score for step in steps), 2)
    if total > rubric.total + TOLERANCE:
        raise ValueError(f"采分点得分之和 {total:g} 超过总分 {rubric.total:g}")
    return Graded(
        score=total,
        max_score=rubric.total,
        steps=steps,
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
    try:
        # 评分表只是批改的前置步骤：给它的时间要有限，剩下的预算留给真正判分的调用，
        # 不然两次重试会把 45 秒吃光，最后一道明明有兜底评分表的题却超时 503。
        async with asyncio.timeout(RUBRIC_TIMEOUT):
            for attempt in (1, 2):
                try:
                    generated = await _ask(
                        model, _GeneratedRubric, RUBRIC_INSTRUCTIONS, [prompt], model_settings
                    )
                    return _scaled(question, generated)
                except Exception as error:  # 模型报错、输出校验不过：再试一次
                    logger.warning("第 %d 次生成评分表没成功：%s", attempt, error)
    except TimeoutError:
        logger.warning("生成评分表超时，改用兜底")
    return None


def _scaled(question: Question, generated: _GeneratedRubric) -> Rubric:
    """模型给的采分点分值不一定正好等于题目分值，按比例缩放到总分。"""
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
    """逐个采分点判命中程度，分数由服务端算；两次都不合格抛 `GradeUnavailable`。"""
    prompt: list[str | BinaryContent] = [
        "\n".join(
            (
                _question_text(question, section),
                f"【参考答案】（只是参考，不作为比对标准）\n{reference_answer(question)}",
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
            return _normalize(raw, rubric)
        except asyncio.CancelledError:
            raise
        except Exception as error:  # 模型报错、输出校验不过：再试一次
            logger.warning("第 %d 次批改没成功：%s", attempt, error)
    raise GradeUnavailable("批改没有给出合格的结果，请稍后再试")
