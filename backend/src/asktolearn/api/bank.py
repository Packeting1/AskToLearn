"""历年真题接口：试卷、题目、作答判分、批改、评分表、统计、校对和素材。

读接口都是同步函数，SQLite 等锁不堵事件循环。题目列表和试卷详情**不带**答案、解析和
参考答案，只有作答（`POST /bank/attempts`）、批改（`POST /bank/grade`）和校对
（`GET /bank/review`、`PATCH`）会返回。
"""

import asyncio
import contextlib
import logging
import sqlite3
import uuid
from datetime import UTC, datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from pydantic_ai import BinaryContent, ModelSettings
from pydantic_ai.models import Model

from asktolearn.api.auth import require_access_token
from asktolearn.api.chat import quick_model_settings, require_inline_image, session_id_for
from asktolearn.api.deps import get_services
from asktolearn.bank import embeddings, grading
from asktolearn.bank.embeddings import Embedder, EmbeddingUnavailable
from asktolearn.bank.models import (
    Attempt,
    BankStats,
    BankSubject,
    PaperDetail,
    PaperRow,
    PublicQuestion,
    Question,
    SectionRow,
    Verify,
    answer_choices,
    is_choice,
)
from asktolearn.bank.store import BankStore
from asktolearn.runtime import Services
from asktolearn.services import fsrs
from asktolearn.services.bank_exercises import concept_of, record_attempt
from asktolearn.services.learning import LearningStore, TextMistake

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/bank", dependencies=[Depends(require_access_token)])

DEFAULT_LIMIT = 20
MAX_LIMIT = 200
StatBy = Literal["year", "kind", "tag", "answer"]
Evidence = Literal["direct", "after_explanation"]
ALLOWED_IMAGES = ("image/png", "image/jpeg")
# 题干附图的单张上限：原图多是扫描件，太大的就不给模型了，文字里还有文件名。
MAX_QUESTION_IMAGE_BYTES = 4 * 1024 * 1024
_IMAGE_SUFFIXES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg"}


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def get_bank(services: Annotated[Services, Depends(get_services)]) -> BankStore:
    if services.bank is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有配置题库（ASKTOLEARN_BANK_PATH 为空）")
    return services.bank


Bank = Annotated[BankStore, Depends(get_bank)]


class PaperOut(BaseModel):
    id: str
    subject: str
    year: int
    title: str
    score_total: float | None
    duration_min: int | None
    source: str | None
    imported_at: str
    questions: int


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


class ReviewQuestion(QuestionOut):
    answer: dict[str, Any]
    explanation: str | None
    solution: str | None
    source: str | None


class PaperList(BaseModel):
    papers: list[PaperOut]


class QuestionList(BaseModel):
    questions: list[QuestionOut]
    total: int


class TopicOut(BaseModel):
    topic: str
    questions: int


class ChapterOut(BaseModel):
    """词表里的一章；`chapter` 是空串表示这一科没有章节（平铺）。"""

    chapter: str
    topics: list[TopicOut]


class TopicList(BaseModel):
    chapters: list[ChapterOut]


class ReviewList(BaseModel):
    questions: list[ReviewQuestion]


class RevisionOut(BaseModel):
    """一次人工修订：改的是哪个字段、原值、新值、时间。"""

    field: str
    old: str
    new: str
    at: str


class RevisionList(BaseModel):
    revisions: list[RevisionOut]


class SectionOut(BaseModel):
    id: str
    idx: int
    title: str
    kind: str
    score: float | None
    material: str | None
    instructions: str | None
    questions: list[QuestionOut]


class QuestionDetail(BaseModel):
    question: QuestionOut
    # 完形、阅读、Part B、翻译的材料在大题上，单题练习和聊天里的真题卡要一起显示。
    section: SectionOut


class PaperDetailOut(BaseModel):
    paper: PaperOut
    sections: list[SectionOut]


class AttemptPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question_id: str = Field(min_length=1, max_length=100)
    # 客户端生成，同一次作答重试时不变；服务端用它保证只记一次账。
    attempt_id: str = Field(min_length=1, max_length=200)
    choice: int | list[int] | None = None
    text: str | None = Field(default=None, max_length=20_000)
    elapsed_ms: int | None = Field(default=None, ge=0)
    mode: Literal["practice", "exam"] = "practice"


class AttemptResult(BaseModel):
    # 文本题没有批改，correct 为 null，答案里给的是参考答案。
    correct: bool | None
    answer: dict[str, Any]
    explanation: str | None
    solution: str | None
    concept: str


class GradePayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question_id: str = Field(min_length=1, max_length=100)
    # 同一次作答重发时不变；不给就由服务端生成一个（那就谈不上幂等）。
    attempt_id: str | None = Field(default=None, min_length=1, max_length=200)
    text: str | None = Field(default=None, max_length=20_000)
    image: str | None = None
    elapsed_ms: int | None = Field(default=None, ge=0)
    # 学生先看了参考答案再写的：这次批改只存档，不算掌握。
    viewed_answer: bool = False
    mode: Literal["practice", "exam"] = "practice"


class GradeOut(BaseModel):
    attempt_id: str
    question_id: str
    # 各采分点换算结果之和：模型只判 hit / partial / miss，分数由服务端算。
    score: float
    max_score: float
    # 得分率 ≥ 0.5 算过；不算掌握的那次仍然给 correct，只是不记进掌握度。
    correct: bool
    evidence: Evidence
    concept: str
    steps: list[grading.StepScore]
    comments: list[grading.Comment]
    errors: list[grading.GradeError]
    summary: str
    rubric: grading.Rubric
    answer: dict[str, Any]
    explanation: str | None
    solution: str | None
    # 学生答案图片在素材目录里的相对路径，前端用 /bank/assets/{path} 取。
    image_path: str | None


class RubricView(BaseModel):
    question_id: str
    rubric: grading.Rubric
    source: str
    created_at: str


class RubricPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rubric: grading.Rubric | None = None
    # 管理员让模型重新出一份；成功才覆盖旧评分表，失败就是 503。
    regenerate: bool = False


class QuestionPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    stem: str | None = Field(default=None, max_length=40_000)
    # 选择题填字母（"B"、"ABD"），文本题填一段话；也接受 {"choices": [...]} / {"text": ...}。
    answer: str | dict[str, Any] | None = None
    explanation: str | None = Field(default=None, max_length=100_000)
    verify: Verify | None = None
    retired: bool | None = None


class StatGroupOut(BaseModel):
    key: str
    questions: int
    score: float
    choice: int
    text: int


class AnswerShareOut(BaseModel):
    answer: str
    questions: int


class CoverageOut(BaseModel):
    subject: str
    years: list[int]
    questions: int


class SampleOut(BaseModel):
    papers: int
    questions: int


class StatsOut(BaseModel):
    subject: str | None
    by: StatBy
    topic: str | None
    since: int | None
    until: int | None
    sample: SampleOut
    total: StatGroupOut
    groups: list[StatGroupOut]
    answers: list[AnswerShareOut]
    coverage: list[CoverageOut]


def _paper_out(paper: PaperRow) -> PaperOut:
    return PaperOut(
        id=paper.id,
        subject=paper.subject,
        year=paper.year,
        title=paper.title,
        score_total=paper.score_total,
        duration_min=paper.duration_min,
        source=paper.source,
        imported_at=paper.imported_at,
        questions=paper.questions,
    )


def _question_out(question: PublicQuestion) -> QuestionOut:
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


def _review_out(question: Question) -> ReviewQuestion:
    return ReviewQuestion(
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
        answer=question.answer,
        explanation=question.explanation,
        solution=question.solution,
        source=question.source,
    )


def _section_out(section: SectionRow) -> SectionOut:
    return SectionOut(
        id=section.id,
        idx=section.idx,
        title=section.title,
        kind=section.kind,
        score=section.score,
        material=section.material,
        instructions=section.instructions,
        questions=[_question_out(question) for question in section.questions],
    )


@router.get("/papers")
def list_papers(bank: Bank, subject: BankSubject | None = None) -> PaperList:
    return PaperList(papers=[_paper_out(paper) for paper in bank.papers(subject)])


@router.get("/papers/{paper_id}")
def get_paper(paper_id: str, bank: Bank) -> PaperDetailOut:
    detail: PaperDetail | None = bank.paper(paper_id)
    if detail is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这份试卷")
    return PaperDetailOut(
        paper=_paper_out(detail.paper),
        sections=[_section_out(section) for section in detail.sections],
    )


@router.get("/questions")
def list_questions(
    bank: Bank,
    subject: BankSubject | None = None,
    year: Annotated[int | None, Query(ge=2000, le=2100)] = None,
    kind: str | None = None,
    topic: str | None = None,
    chapter: str | None = None,
    q: str | None = None,
    limit: Annotated[int, Query(ge=1, le=MAX_LIMIT)] = DEFAULT_LIMIT,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> QuestionList:
    questions, total = bank.questions(
        subject=subject,
        year=year,
        kind=kind,
        topic=topic,
        chapter=chapter,
        query=q,
        limit=limit,
        offset=offset,
    )
    return QuestionList(questions=[_question_out(question) for question in questions], total=total)


@router.get("/topics")
def list_topics(bank: Bank, subject: BankSubject) -> TopicList:
    """考点受控词表（章节 → 考点），由导入时从题目统计出来；没有该科就是空数组。"""
    return TopicList(
        chapters=[
            ChapterOut(
                chapter=chapter.chapter,
                topics=[
                    TopicOut(topic=topic.topic, questions=topic.questions)
                    for topic in chapter.topics
                ],
            )
            for chapter in bank.topics(subject)
        ]
    )


@router.get("/questions/{question_id}")
def get_question(question_id: str, bank: Bank) -> QuestionDetail:
    question = bank.question(question_id)
    section = bank.section(question.section_id) if question is not None else None
    if question is None or section is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这道题")
    return QuestionDetail(question=_question_out(question), section=_section_out(section))


@router.post("/attempts")
def submit_attempt(
    body: AttemptPayload,
    bank: Bank,
    services: Annotated[Services, Depends(get_services)],
) -> AttemptResult:
    question = bank.question(body.question_id)
    if question is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这道题")
    correct_choices = answer_choices(question.answer)
    if is_choice(question.kind):
        given = _given_choices(body.choice, question)
        if not correct_choices:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT, "这道题还没有参考答案，暂时不能判分"
            )
        if len(correct_choices) == 1 and len(given) > 1:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "单选题只能选一个")
        correct: bool | None = set(given) == set(correct_choices)
    else:
        given = []
        correct = None
    concept = concept_of(question)
    if correct is not None:
        record_attempt(
            services.learning, question, concept, given, body.attempt_id, body.elapsed_ms
        )
    _save_attempt(bank, question, body, given, correct)
    return AttemptResult(
        correct=correct,
        answer=question.answer,
        explanation=question.explanation,
        solution=question.solution,
        concept=concept,
    )


def _save_attempt(
    bank: BankStore,
    question: Question,
    body: AttemptPayload,
    given: list[int],
    correct: bool | None,
) -> None:
    """存档这次作答；同一次作答重发时 `attempts` 里已有一行，不再覆盖。"""
    try:
        bank.save_attempt(
            Attempt(
                id=body.attempt_id,
                question_id=question.id,
                mode=body.mode,
                choice=given or None,
                text=body.text,
                image_path=None,
                elapsed_ms=body.elapsed_ms,
                viewed_answer=False,
                correct=correct,
                score=None,
                max_score=question.score,
                grade=None,
                created_at=_now(),
            )
        )
    except (sqlite3.Error, OSError):
        logger.warning("题库作答没能存档", exc_info=True)


def _given_choices(choice: int | list[int] | None, question: Question) -> list[int]:
    if not question.options:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "这道题的选项在原图里，暂时不能在这里作答"
        )
    if choice is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "选择题要带上 choice")
    raw = [choice] if isinstance(choice, int) else choice
    if not raw:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "至少要选一个选项")
    for index in raw:
        if not 0 <= index < len(question.options):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"选项下标越界：{index}")
    return sorted(set(raw))


@router.post("/grade")
async def grade_answer(
    body: GradePayload,
    request: Request,
    bank: Bank,
    services: Annotated[Services, Depends(get_services)],
) -> GradeOut:
    """批改一份主观题作答：先取（或生成）评分表，再让模型按步骤给分。"""
    settings = services.settings
    question = bank.question(body.question_id)
    if question is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这道题")
    if is_choice(question.kind):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "选择题用 /bank/attempts 判分，不用批改"
        )
    text = (body.text or "").strip()
    if not text and body.image is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "交一段文字或一张答案图片")
    attempt_id = body.attempt_id or uuid.uuid4().hex
    # 同一份作答再要一次结果：直接给上次的，不重复批、不重复记账。
    stored = bank.attempt(attempt_id)
    if stored is not None and stored.grade is not None:
        return _grade_out(question, attempt_id, stored.image_path, stored.grade)
    image = None
    if body.image is not None:
        if not settings.llm_vision:
            raise HTTPException(status.HTTP_409_CONFLICT, "当前配置的模型不能看图，只能交文字答案")
        image = _answer_image(body.image)
    if not request.app.state.grade_limiter.allow(question.id):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "这道题刚批改过，稍等一下")

    section = bank.section(question.section_id)
    model = services.tutor_agent.model
    model_settings = quick_model_settings(settings, session_id_for(f"bank-grade:{attempt_id}"))
    try:
        async with asyncio.timeout(grading.GRADE_TIMEOUT):
            rubric = await _rubric_for(bank, question, section, model, model_settings)
            graded = await grading.grade(
                model=model,
                question=question,
                section=section,
                rubric=rubric,
                text=text or None,
                image=image,
                question_images=_question_images(bank, question, settings.llm_vision),
                model_settings=model_settings,
            )
    except TimeoutError as error:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "批改超时了，请稍后再试"
        ) from error
    except grading.GradeUnavailable as error:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(error)) from error
    return _save_grade(bank, services, question, body, attempt_id, text, image, rubric, graded)


async def _rubric_for(
    bank: BankStore,
    question: Question,
    section: SectionRow | None,
    model: Model | str | None,
    model_settings: ModelSettings | None,
    *,
    regenerate: bool = False,
    allow_fallback: bool = True,
) -> grading.Rubric:
    """拿到这道题的评分表：库里有的直接用，没有才让模型出一份（并缓存）。

    评分表生成失败不报错，按参考答案的要点均分顶上：粗一点的评分表也好过批不了。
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
        generated = grading.fallback_rubric(question)
        source = "fallback"
    else:
        source = "ai"
    with contextlib.suppress(sqlite3.Error, OSError):
        bank.save_rubric(question.id, generated.model_dump(), source)
    return generated


def _answer_image(data_uri: str) -> BinaryContent:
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


def _question_images(bank: BankStore, question: Question, vision: bool) -> list[BinaryContent]:
    """题干附图也交给模型看；读不出来、太大或没有视觉能力就当没有。"""
    if not vision:
        return []
    images: list[BinaryContent] = []
    for name in question.images[: grading.MAX_QUESTION_IMAGES]:
        target = bank.resolve_asset(name)
        media_type = _IMAGE_SUFFIXES.get(target.suffix.lower()) if target is not None else None
        if target is None or media_type is None:
            continue
        try:
            data = target.read_bytes()
        except OSError:
            continue
        if len(data) <= MAX_QUESTION_IMAGE_BYTES:
            images.append(BinaryContent(data=data, media_type=media_type))
    return images


def _save_grade(
    bank: BankStore,
    services: Services,
    question: Question,
    body: GradePayload,
    attempt_id: str,
    text: str,
    image: BinaryContent | None,
    rubric: grading.Rubric,
    graded: grading.Graded,
) -> GradeOut:
    """存作答与批改结果，再按得分率记掌握度（先看过答案的那次只存档）。"""
    concept = concept_of(question)
    correct, rating = grading.outcome(graded.score, graded.max_score)
    evidence: Evidence = "after_explanation" if body.viewed_answer else "direct"
    image_path = None
    if image is not None:
        suffix = "png" if image.media_type == "image/png" else "jpg"
        with contextlib.suppress(OSError):
            image_path = bank.save_answer_image(attempt_id, image.data, suffix)
    record: dict[str, Any] = {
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
    with contextlib.suppress(sqlite3.Error, OSError):
        bank.save_attempt(
            Attempt(
                id=attempt_id,
                question_id=question.id,
                mode=body.mode,
                choice=None,
                text=text or None,
                image_path=image_path,
                elapsed_ms=body.elapsed_ms,
                viewed_answer=body.viewed_answer,
                correct=correct,
                score=graded.score,
                max_score=graded.max_score,
                grade=record,
                created_at=_now(),
            ),
            overwrite=True,
        )
    if evidence == "direct":
        _record_grade(
            services.learning, question, concept, correct, rating, attempt_id, body, text, graded
        )
    return _grade_out(question, attempt_id, image_path, record)


def _record_grade(
    learning: LearningStore | None,
    question: Question,
    concept: str,
    correct: bool,
    rating: fsrs.Rating,
    attempt_id: str,
    body: GradePayload,
    text: str,
    graded: grading.Graded,
) -> None:
    if learning is None:
        return
    mistake = (
        None
        if correct
        else TextMistake(
            question=question.stem,
            answer=grading.reference_answer(question),
            choice=text or "（只交了图片）",
            explanation=graded.summary,
        )
    )
    try:
        learning.record_quiz(
            f"grade:{attempt_id}",
            concept,
            correct,
            body.elapsed_ms,
            rating=rating,
            text_mistake=mistake,
        )
    except (sqlite3.Error, OSError, ValueError):
        logger.warning("题库批改没能记进学习存储", exc_info=True)


def _grade_out(
    question: Question, attempt_id: str, image_path: str | None, grade: dict[str, Any]
) -> GradeOut:
    return GradeOut(
        attempt_id=attempt_id,
        question_id=question.id,
        answer=question.answer,
        explanation=question.explanation,
        solution=question.solution,
        image_path=image_path,
        **grade,
    )


@router.get("/rubrics/{question_id}")
def get_rubric(question_id: str, bank: Bank) -> RubricView:
    question = bank.question(question_id)
    if question is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这道题")
    if is_choice(question.kind):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "选择题不用评分表")
    stored = bank.rubric(question_id)
    if stored is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "这道题还没有评分表（第一次批改时生成）")
    return RubricView(
        question_id=question_id,
        rubric=grading.Rubric.model_validate(stored.rubric),
        source=stored.source,
        created_at=stored.created_at,
    )


@router.put("/rubrics/{question_id}")
async def put_rubric(
    question_id: str,
    body: RubricPayload,
    bank: Bank,
    services: Annotated[Services, Depends(get_services)],
) -> RubricView:
    """管理员校对评分表：直接给一份（source=manual），或让模型重新生成。"""
    question = bank.question(question_id)
    if question is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这道题")
    if is_choice(question.kind):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "选择题不用评分表")
    if body.regenerate:
        settings = services.settings
        model_settings = quick_model_settings(
            settings, session_id_for(f"bank-rubric:{question_id}")
        )
        try:
            async with asyncio.timeout(grading.GRADE_TIMEOUT):
                rubric = await _rubric_for(
                    bank,
                    question,
                    bank.section(question.section_id),
                    services.tutor_agent.model,
                    model_settings,
                    regenerate=True,
                    allow_fallback=False,
                )
        except TimeoutError as error:
            raise HTTPException(
                status.HTTP_503_SERVICE_UNAVAILABLE, "评分表生成超时了，请稍后再试"
            ) from error
        source = "ai"
    elif body.rubric is not None:
        rubric = body.rubric
        source = "manual"
    else:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "要么给一份评分表，要么要求重新生成"
        )
    stored = bank.save_rubric(question_id, rubric.model_dump(), source)
    return RubricView(
        question_id=question_id,
        rubric=rubric,
        source=stored.source,
        created_at=stored.created_at,
    )


@router.get("/stats")
def get_stats(
    bank: Bank,
    subject: BankSubject | None = None,
    by: StatBy = "year",
    topic: str | None = None,
    since: Annotated[int | None, Query(ge=2000, le=2100)] = None,
    until: Annotated[int | None, Query(ge=2000, le=2100)] = None,
) -> StatsOut:
    stats: BankStats = bank.stats(subject=subject, by=by, topic=topic, since=since, until=until)
    return StatsOut(
        subject=subject,
        by=by,
        topic=topic,
        since=since,
        until=until,
        sample=SampleOut(papers=stats.sample.papers, questions=stats.sample.questions),
        total=StatGroupOut(
            key="合计",
            questions=stats.total.questions,
            score=stats.total.score,
            choice=stats.total.choice,
            text=stats.total.text,
        ),
        groups=[
            StatGroupOut(
                key=group.key,
                questions=group.questions,
                score=group.score,
                choice=group.choice,
                text=group.text,
            )
            for group in stats.groups
        ],
        answers=[
            AnswerShareOut(answer=share.answer, questions=share.questions)
            for share in stats.answers
        ],
        coverage=[
            CoverageOut(
                subject=coverage.subject,
                years=list(coverage.years),
                questions=coverage.questions,
            )
            for coverage in stats.coverage
        ],
    )


@router.get("/review")
def review(
    bank: Bank,
    verify: Verify = "missing_answer",
    limit: Annotated[int, Query(ge=1, le=MAX_LIMIT)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> ReviewList:
    return ReviewList(
        questions=[_review_out(question) for question in bank.review(verify, limit, offset)]
    )


@router.patch("/questions/{question_id}")
def patch_question(question_id: str, body: QuestionPatch, bank: Bank) -> ReviewQuestion:
    try:
        question = bank.patch(
            question_id,
            stem=body.stem,
            answer=body.answer,
            explanation=body.explanation,
            verify=body.verify,
            retired=body.retired,
        )
    except ValueError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from error
    if question is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这道题")
    return _review_out(question)


@router.get("/questions/{question_id}/revisions")
def get_revisions(question_id: str, bank: Bank) -> RevisionList:
    """人工改答案 / 题干的记录，旧的在前。"""
    if bank.question(question_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这道题")
    return RevisionList(
        revisions=[
            RevisionOut(field=field, old=old, new=new, at=at)
            for field, old, new, at in bank.revisions(question_id)
        ]
    )


@router.get("/assets/{path:path}")
def get_asset(path: str, bank: Bank) -> FileResponse:
    target = bank.resolve_asset(path)
    if target is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这张图片")
    return FileResponse(target)


@router.get("/report")
def get_report(bank: Bank) -> dict[str, Any]:
    report = bank.report()
    if report is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "还没有导入过题库")
    return report


# ---- 语义检索 ----


def get_embedder(services: Annotated[Services, Depends(get_services)]) -> Embedder:
    if services.embedder is None:
        raise HTTPException(
            status.HTTP_501_NOT_IMPLEMENTED, "没有配置嵌入服务（语义检索），只能用关键词搜索"
        )
    return services.embedder


Embed = Annotated[Embedder, Depends(get_embedder)]


class EmbeddingStatus(BaseModel):
    configured: bool
    model: str
    # 非作废的题数，和这个模型下已经嵌好的题数。
    questions: int
    embedded: int


class IndexPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    subject: BankSubject | None = None
    # 题面或模型没变也重嵌一遍。
    force: bool = False
    # 一次最多看多少道题：首次建索引要调很多次，别让一个请求跑十几分钟。
    limit: int = Field(default=200, ge=1, le=2000)


class IndexResult(BaseModel):
    embedded: int
    skipped: int
    failed: int
    remaining: int


class SearchHitOut(BaseModel):
    question: QuestionOut
    # RRF 合并分，只用来排序，不是相似度。
    score: float
    matched: Literal["keyword", "semantic", "both"]


class SearchOut(BaseModel):
    results: list[SearchHitOut]
    total: int
    # 这一次有没有用上语义（没配嵌入或嵌入服务出错时是 false，只有关键词结果）。
    semantic: bool


@router.get("/embeddings/status")
def embedding_status(bank: Bank, embedder: Embed) -> EmbeddingStatus:
    questions, embedded = bank.embedding_counts(model=embedder.model)
    return EmbeddingStatus(
        configured=True, model=embedder.model, questions=questions, embedded=embedded
    )


@router.post("/embeddings/index")
async def index_embeddings(body: IndexPayload, bank: Bank, embedder: Embed) -> IndexResult:
    """建一批索引。首次建索引用 CLI 循环调用它，见 `bank/cli.py` 的 embed 命令。"""
    try:
        stats = await embeddings.index_questions(
            bank, embedder, subject=body.subject, force=body.force, limit=body.limit
        )
    except EmbeddingUnavailable as error:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(error)) from error
    return IndexResult(
        embedded=stats.embedded,
        skipped=stats.skipped,
        failed=stats.failed,
        remaining=stats.remaining,
    )


@router.get("/search")
async def search_bank(
    bank: Bank,
    services: Annotated[Services, Depends(get_services)],
    q: Annotated[str, Query(min_length=1, max_length=200)],
    subject: BankSubject | None = None,
    limit: Annotated[int, Query(ge=1, le=MAX_LIMIT)] = 10,
) -> SearchOut:
    """关键词 + 语义混合检索。嵌入没配或出错时只返回关键词结果，`semantic` 标 false。"""
    result = await embeddings.search(bank, services.embedder, q, subject=subject, limit=limit)
    return SearchOut(
        results=[
            SearchHitOut(question=_question_out(hit.question), score=hit.score, matched=hit.matched)
            for hit in result.hits
        ],
        total=result.total,
        semantic=result.semantic,
    )
