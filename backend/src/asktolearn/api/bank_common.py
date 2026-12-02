"""题库和模拟考试两个路由共用的题面序列化、图片与评分表工具。

两边都要把公开题转成响应模型、把答案图片和题干附图交给模型、取（或生成）评分表，
这些规则各写一份时很容易一处改了另一处没改，所以集中在这里。答案字段只出现在
`ReviewQuestion` / 作答 / 成绩这些明确允许的地方，公开题形状里没有它们。
"""

from __future__ import annotations

import contextlib
import logging
import sqlite3
from typing import Any

from fastapi import HTTPException, status
from pydantic import BaseModel, ValidationError
from pydantic_ai import BinaryContent, ModelSettings
from pydantic_ai.models import Model

from asktolearn.api.chat import require_inline_image
from asktolearn.bank import grading
from asktolearn.bank.models import PublicQuestion, Question, SectionRow
from asktolearn.bank.store import BankStore

logger = logging.getLogger(__name__)

ALLOWED_IMAGES = ("image/png", "image/jpeg")
# 题干附图的单张上限：原图多是扫描件，太大的就不给模型了，文字里还有文件名。
MAX_QUESTION_IMAGE_BYTES = 4 * 1024 * 1024
IMAGE_SUFFIXES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg"}


class QuestionOut(BaseModel):
    id: str
    paper_id: str
    section_id: str
    subject: str
    year: int
    number: int
    kind: str
    score: float | None
    stem: str
    options: list[str]
    images: list[str]
    tags: list[str]
    topic: str
    # 408 的章；其它科是 null。
    chapter: str | None
    verify: str
    retired: bool


class SectionOut(BaseModel):
    id: str
    idx: int
    title: str
    kind: str
    score: float | None
    material: str | None
    instructions: str | None
    questions: list[QuestionOut]


def question_out(question: PublicQuestion) -> QuestionOut:
    return QuestionOut(
        id=question.id,
        paper_id=question.paper_id,
        section_id=question.section_id,
        subject=question.subject,
        year=question.year,
        number=question.number,
        kind=question.kind,
        score=question.score,
        stem=question.stem,
        options=list(question.options),
        images=list(question.images),
        tags=list(question.tags),
        topic=question.topic,
        chapter=question.chapter,
        verify=question.verify,
        retired=question.retired,
    )


def section_out(section: SectionRow) -> SectionOut:
    return SectionOut(
        id=section.id,
        idx=section.idx,
        title=section.title,
        kind=section.kind,
        score=section.score,
        material=section.material,
        instructions=section.instructions,
        questions=[question_out(question) for question in section.questions],
    )


def inline_image(data_uri: str) -> BinaryContent:
    """内嵌的答案图片：只收 PNG / JPEG，大小和 /chat 的图片一套上限。"""
    require_inline_image(data_uri)
    try:
        image = BinaryContent.from_data_uri(data_uri)
    except ValueError as error:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "图片数据不正确") from error
    if image.media_type not in ALLOWED_IMAGES:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "只支持 PNG 或 JPEG 图片")
    if len(image.data) > grading.MAX_ANSWER_IMAGE_BYTES:
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "答案图片不能超过 8 MB")
    return image


def question_images(bank: BankStore, question: Question, vision: bool) -> list[BinaryContent]:
    """题干附图也交给模型看；读不出来、太大或没有视觉能力就当没有。"""
    if not vision:
        return []
    images: list[BinaryContent] = []
    for name in question.images[: grading.MAX_QUESTION_IMAGES]:
        target = bank.resolve_asset(name)
        media_type = IMAGE_SUFFIXES.get(target.suffix.lower()) if target is not None else None
        if target is None or media_type is None:
            continue
        try:
            data = target.read_bytes()
        except OSError:
            continue
        if len(data) <= MAX_QUESTION_IMAGE_BYTES:
            images.append(BinaryContent(data=data, media_type=media_type))
    return images


async def rubric_for(
    bank: BankStore,
    question: Question,
    section: SectionRow | None,
    model: Model | str | None,
    model_settings: ModelSettings | None,
    *,
    regenerate: bool = False,
    allow_fallback: bool = True,
) -> grading.Rubric:
    """拿到评分表：库里有的直接用，没有才让模型出一份（并缓存）。

    生成失败不报错，按参考答案的要点均分顶上：粗一点的评分表也好过批不了。
    """
    if not regenerate:
        stored = bank.rubric(question.id)
        if stored is not None:
            try:
                return grading.Rubric.model_validate(stored.rubric)
            except ValidationError:
                logger.warning("题库里 %s 的评分表不合法，重新生成", question.id)
    generated = await grading.generate_rubric(
        model=model, question=question, section=section, model_settings=model_settings
    )
    if generated is None:
        if not allow_fallback:
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "评分表没能生成，请稍后再试")
        rubric = grading.fallback_rubric(question)
        source = "fallback"
    else:
        rubric = generated
        source = "ai"
    with contextlib.suppress(sqlite3.Error, OSError):
        bank.save_rubric(question.id, rubric.model_dump(), source)
    return rubric


def grade_record(
    graded: grading.Graded,
    rubric: grading.Rubric,
    *,
    concept: str,
    evidence: str,
    correct: bool,
) -> dict[str, Any]:
    """一次批改的存档形状；练习的 `attempts.grade` 和考试的 `exam_answers.grade` 共用。"""
    return {
        "score": graded.score,
        "max_score": graded.max_score,
        "correct": correct,
        "evidence": evidence,
        "concept": concept,
        "steps": [step.model_dump() for step in graded.steps],
        "comments": [comment.model_dump() for comment in graded.comments],
        "errors": [error.model_dump() for error in graded.errors],
        "summary": graded.summary,
        "rubric": rubric.model_dump(),
    }
