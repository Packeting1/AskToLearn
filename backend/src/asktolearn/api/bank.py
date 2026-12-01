"""历年真题接口：试卷、题目、作答判分、统计、校对和素材。

读接口都是同步函数，SQLite 等锁不堵事件循环。题目列表和试卷详情**不带**答案、解析和
参考答案，只有作答（`POST /bank/attempts`）和校对（`GET /bank/review`、`PATCH`）会返回。
"""

import logging
import sqlite3
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field

from asktolearn.api.auth import require_access_token
from asktolearn.api.deps import get_services
from asktolearn.bank.models import (
    SUBJECTS,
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
from asktolearn.services.learning import MAX_CONCEPT_CHARS, LearningStore, QuizSnapshot

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/bank", dependencies=[Depends(require_access_token)])

DEFAULT_LIMIT = 20
MAX_LIMIT = 200
StatBy = Literal["year", "kind", "tag", "answer"]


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


class ReviewList(BaseModel):
    questions: list[ReviewQuestion]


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


class StatsOut(BaseModel):
    subject: str | None
    by: StatBy
    since: int | None
    until: int | None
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
    q: str | None = None,
    limit: Annotated[int, Query(ge=1, le=MAX_LIMIT)] = DEFAULT_LIMIT,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> QuestionList:
    questions, total = bank.questions(
        subject=subject,
        year=year,
        kind=kind,
        topic=topic,
        query=q,
        limit=limit,
        offset=offset,
    )
    return QuestionList(questions=[_question_out(question) for question in questions], total=total)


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
    concept = (question.topic or SUBJECTS.get(question.subject, question.subject))[
        :MAX_CONCEPT_CHARS
    ]
    _record(services.learning, question, concept, correct, given, correct_choices, body)
    return AttemptResult(
        correct=correct,
        answer=question.answer,
        explanation=question.explanation,
        solution=question.solution,
        concept=concept,
    )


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


def _record(
    learning: LearningStore | None,
    question: Question,
    concept: str,
    correct: bool | None,
    given: list[int],
    correct_choices: tuple[int, ...],
    body: AttemptPayload,
) -> None:
    """把这次作答记进掌握度和错题本；学习存储关着、或文本题没有对错时不记。"""
    if learning is None or correct is None:
        return
    snapshot = None
    # 错题本里的题是单选格式，多选题存进去会显示成单选的错题，所以只记掌握度。
    if not correct and len(given) == 1 and len(correct_choices) == 1:
        snapshot = QuizSnapshot(
            question=question.stem,
            options=list(question.options),
            answer=correct_choices[0],
            choice=given[0],
            explanation=question.explanation or question.solution or "",
        )
    try:
        learning.record_quiz(
            f"bank:{body.attempt_id}",
            concept,
            correct,
            body.elapsed_ms,
            snapshot=snapshot,
        )
    except (sqlite3.Error, OSError, ValueError):
        logger.warning("题库作答没能记进学习存储", exc_info=True)


@router.get("/stats")
def get_stats(
    bank: Bank,
    subject: BankSubject | None = None,
    by: StatBy = "year",
    since: Annotated[int | None, Query(ge=2000, le=2100)] = None,
    until: Annotated[int | None, Query(ge=2000, le=2100)] = None,
) -> StatsOut:
    stats: BankStats = bank.stats(subject=subject, by=by, since=since, until=until)
    return StatsOut(
        subject=subject,
        by=by,
        since=since,
        until=until,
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
