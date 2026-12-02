"""模拟考试接口：组卷、考场（保存与续考）、交卷判分、主观题批改、成绩和导出。

交卷前所有返回都不带答案：试卷详情只用题库的公开题形状，作答里只有学生自己的选择、
文字和图片；答案、解析、参考答案只在成绩和导出（`?answers=1`，已交卷）里出现。
"""

import asyncio
import contextlib
import logging
import sqlite3
from collections import Counter
from datetime import UTC, datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, ConfigDict, Field
from pydantic_ai import BinaryContent

from asktolearn.api.auth import require_access_token
from asktolearn.api.bank import get_bank
from asktolearn.api.bank_common import (
    IMAGE_SUFFIXES,
    QuestionOut,
    SectionOut,
    grade_record,
    inline_image,
    question_images,
    question_out,
    rubric_for,
)
from asktolearn.api.deps import get_services
from asktolearn.bank import exams as assembly
from asktolearn.bank import grading, observations
from asktolearn.bank.exam_store import (
    ExamAnswer,
    ExamQuestion,
    ExamRow,
    ExamStore,
    QuestionKey,
    public_of,
)
from asktolearn.bank.export import build_exam_docx
from asktolearn.bank.models import (
    SUBJECTS,
    Attempt,
    BankSubject,
    Question,
    SectionRow,
    answer_choices,
    is_choice,
)
from asktolearn.bank.store import BankStore
from asktolearn.runtime import Services
from asktolearn.services import fsrs
from asktolearn.services.bank_exercises import snapshot_of
from asktolearn.services.learning import (
    MAX_CONCEPT_CHARS,
    LearningStore,
    TextMistake,
)
from asktolearn.services.llm import quick_model_settings, session_id_for

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/bank/exams", dependencies=[Depends(require_access_token)])
DOCX_MEDIA = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
# 分数是小数算出来的，比较「有没有失分」留一点浮点余量。
TOLERANCE = 0.001

Bank = Annotated[BankStore, Depends(get_bank)]


def get_store(bank: Bank) -> ExamStore:
    return bank.exam_store()


Store = Annotated[ExamStore, Depends(get_store)]


class ExamPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["real", "simulated"]
    subject: BankSubject
    # `real` 要指定整份试卷；`simulated` 不要。
    paper_id: str | None = Field(default=None, max_length=100)


class ObservationOut(BaseModel):
    text: str
    generated_at: str


class ExamOut(BaseModel):
    id: str
    title: str
    subject: str
    kind: str
    status: str
    duration_min: int
    total_score: float
    score: float | None
    questions: int
    paper_ids: list[str]
    blueprint: dict[str, Any]
    started_at: str
    submitted_at: str | None
    graded_at: str | None
    created_at: str
    # 倒计时；已交卷的卷子是 0，超时未交是负数（仍可交卷，交上去会标 late）。
    remaining_seconds: int
    late: bool
    # 交卷后模型写的行为观察；还没生成时是 None。
    observation: ObservationOut | None = None


class ExamList(BaseModel):
    exams: list[ExamOut]


class AnswerOut(BaseModel):
    question_id: str
    choice: int | list[int] | None
    text: str | None
    image_path: str | None
    elapsed_ms: int | None
    # 学生自己的作答行为（停留、改动、画板），不是答案；交卷前只返回本人的记录。
    observation: dict[str, Any] | None = None


class ExamDetail(BaseModel):
    exam: ExamOut
    sections: list[SectionOut]
    answers: list[AnswerOut]


class SaveAnswerPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question_id: str = Field(min_length=1, max_length=100)
    choice: int | list[int] | None = None
    text: str | None = Field(default=None, max_length=20_000)
    image: str | None = None
    elapsed_ms: int | None = Field(default=None, ge=0)
    observation: observations.ExamBehavior | None = None


class ObservePayload(BaseModel):
    """还没作答、只记录了行为的题（例如只看了看就跳过）。"""

    model_config = ConfigDict(extra="forbid")

    question_id: str = Field(min_length=1, max_length=100)
    observation: observations.ExamBehavior


class BoardPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    image: str


class SubmitPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # 交卷时把草稿画板的最后一屏一起交上来；没有开过画板就不带。
    board_image: str | None = None


class ObservationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # 已经生成过时，只有明确要求才重新写一份。
    regenerate: bool = False


class BehaviorOut(BaseModel):
    question_id: str
    number: int
    behavior: observations.ExamBehavior


class PendingQuestion(BaseModel):
    question_id: str
    number: int
    kind: str
    score: float


class SubmitOut(BaseModel):
    exam: ExamOut
    # 主观题：交卷后要逐题批改。
    pending: list[PendingQuestion]
    # 选择题没有参考答案（个别真题缺答案）：不计分，也不进错题本。
    unscored: list[PendingQuestion]
    late: bool


class ExamGradeOut(BaseModel):
    question_id: str
    number: int
    score: float
    max_score: float
    correct: bool
    summary: str


class GradeOut(BaseModel):
    exam: ExamOut
    graded: ExamGradeOut | None
    pending: list[PendingQuestion]
    remaining: int


class KindScore(BaseModel):
    kind: str
    questions: int
    score: float
    max: float
    correct: int


class TopicScore(BaseModel):
    topic: str
    questions: int
    score: float
    max: float


class TopicCompare(BaseModel):
    topic: str
    exam_questions: int
    exam_share: float
    history_questions: int
    history_share: float
    # 这个考点上丢了多少分（没批改完的主观题按满分算）。
    lost: float


class TimeItem(BaseModel):
    question_id: str
    number: int
    elapsed_ms: int | None


class Timing(BaseModel):
    total_ms: int
    answered: int
    average_ms: int
    items: list[TimeItem]


class MistakeOut(BaseModel):
    question_id: str
    number: int
    kind: str
    topic: str
    stem: str
    options: list[str]
    images: list[str]
    choice: int | list[int] | None
    answer: dict[str, Any]
    explanation: str | None
    solution: str | None
    score: float
    max_score: float


class ResultOut(BaseModel):
    exam: ExamOut
    score: float
    total_score: float
    choice_score: float
    choice_max: float
    text_score: float
    text_max: float
    by_kind: list[KindScore]
    by_topic: list[TopicScore]
    compare: list[TopicCompare]
    timing: Timing
    mistakes: list[MistakeOut]
    pending: list[PendingQuestion]
    unscored: list[PendingQuestion]
    # 交卷后模型写的行为观察；还没生成时是 None。
    observation: ObservationOut | None = None
    # 每题的上报行为（没上报的题不出现）。
    behaviors: list[BehaviorOut] = []


def _now() -> datetime:
    return datetime.now(UTC)


def _remaining(exam: ExamRow) -> int:
    if exam.status != "in_progress":
        return 0
    started = datetime.fromisoformat(exam.started_at)
    return int(exam.duration_min * 60 - (_now() - started).total_seconds())


def _late(exam: ExamRow) -> bool:
    if not exam.submitted_at:
        return False
    started = datetime.fromisoformat(exam.started_at)
    submitted = datetime.fromisoformat(exam.submitted_at)
    return (submitted - started).total_seconds() > exam.duration_min * 60


def _exam_out(exam: ExamRow) -> ExamOut:
    return ExamOut(
        id=exam.id,
        title=exam.title,
        subject=exam.subject,
        kind=exam.kind,
        status=exam.status,
        duration_min=exam.duration_min,
        total_score=exam.total_score,
        score=exam.score,
        questions=exam.questions,
        paper_ids=list(exam.paper_ids),
        blueprint=exam.blueprint,
        started_at=exam.started_at,
        submitted_at=exam.submitted_at,
        graded_at=exam.graded_at,
        created_at=exam.created_at,
        remaining_seconds=_remaining(exam),
        late=_late(exam),
        observation=_observation_out(exam),
    )


def _exam_or_404(store: ExamStore, exam_id: str) -> ExamRow:
    exam = store.get(exam_id)
    if exam is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这场考试")
    return exam


@router.post("")
def create_exam(body: ExamPayload, bank: Bank, store: Store) -> ExamOut:
    if body.kind == "real":
        if not body.paper_id:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "整份真题卷要指定 paper_id")
        detail = bank.paper(body.paper_id)
        if detail is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这份试卷")
        if detail.paper.subject != body.subject:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "这份试卷不是这个科目")
        pool = store.pool(paper_id=body.paper_id)
        assembled = assembly.assemble_real(
            pool, paper_id=body.paper_id, score_total=detail.paper.score_total
        )
        title = f"{detail.paper.title}（模拟考）"
    else:
        pool = store.pool(subject=body.subject)
        if not pool:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "题库里没有这个科目的题")
        assembled = assembly.assemble_simulated(pool, subject=body.subject)
        if assembled is None:
            raise HTTPException(
                status.HTTP_409_CONFLICT, "这个科目的题不够组一份仿真卷，先做整份真题卷"
            )
        title = f"{assembly.subject_name(body.subject)} 仿真卷"
    if not assembled.items:
        raise HTTPException(status.HTTP_409_CONFLICT, "题库里没有可出卷的题")
    exam = store.create(
        title=title,
        subject=body.subject,
        kind=body.kind,
        blueprint=assembled.blueprint,
        duration_min=assembly.EXAM_MINUTES[body.subject],
        total_score=assembled.total_score,
        items=assembled.items,
    )
    return _exam_out(exam)


@router.get("")
def list_exams(
    store: Store,
    subject: BankSubject | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> ExamList:
    return ExamList(exams=[_exam_out(exam) for exam in store.history(subject=subject, limit=limit)])


@router.get("/{exam_id}")
def get_exam(exam_id: str, bank: Bank, store: Store) -> ExamDetail:
    exam = _exam_or_404(store, exam_id)
    questions = store.questions(exam_id)
    return ExamDetail(
        exam=_exam_out(exam),
        sections=_sections(bank, questions),
        answers=[_answer_out(answer) for answer in store.answers(exam_id).values()],
    )


@router.put("/{exam_id}/answers")
def save_answer(exam_id: str, body: SaveAnswerPayload, bank: Bank, store: Store) -> AnswerOut:
    exam = _exam_or_404(store, exam_id)
    if exam.status != "in_progress":
        raise HTTPException(status.HTTP_409_CONFLICT, "已经交卷，不能再改作答")
    question = next(
        (item for item in store.questions(exam_id) if item.id == body.question_id), None
    )
    if question is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "这场考试里没有这道题")
    choice = _check_choice(body.choice, question)
    text = body.text
    if text is not None and not text.strip():
        text = None
    image_path = None
    if body.image is not None:
        image = inline_image(body.image)
        suffix = "png" if image.media_type == "image/png" else "jpg"
        with contextlib.suppress(OSError):
            image_path = bank.save_answer_image(f"exam:{exam_id}:{question.id}", image.data, suffix)
    previous = store.answers(exam_id).get(question.id)
    if image_path is None and previous is not None:
        # 这次没交新图就留着上一张，免得只改文字把图片弄丢。
        image_path = previous.image_path
    if choice is None and text is None and image_path is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "至少要有作答")
    store.save_answer(
        exam_id,
        question.id,
        choice=choice,
        text=text,
        image_path=image_path,
        elapsed_ms=body.elapsed_ms,
        observation=(body.observation.model_dump() if body.observation is not None else None),
    )
    answer = store.answers(exam_id)[question.id]
    return _answer_out(answer)


@router.put("/{exam_id}/observe", status_code=status.HTTP_204_NO_CONTENT)
def save_exam_observation(exam_id: str, body: ObservePayload, store: Store) -> Response:
    """只记行为（还没作答的题也要记）；不改作答、分数或批改结果。"""
    exam = _exam_or_404(store, exam_id)
    if exam.status != "in_progress":
        raise HTTPException(status.HTTP_409_CONFLICT, "已经交卷，不能再记观察")
    if not any(item.id == body.question_id for item in store.questions(exam_id)):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "这场考试里没有这道题")
    store.save_observation(exam_id, body.question_id, body.observation.model_dump())
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{exam_id}/board")
def save_exam_board(exam_id: str, body: BoardPayload, bank: Bank, store: Store) -> dict[str, str]:
    """存一张草稿画板截图，交卷后给行为观察看。"""
    exam = _exam_or_404(store, exam_id)
    if exam.status != "in_progress":
        raise HTTPException(status.HTTP_409_CONFLICT, "已经交卷，不能再上传草稿")
    image = inline_image(body.image)
    suffix = "png" if image.media_type == "image/png" else "jpg"
    path = bank.save_answer_image(f"exam:{exam_id}:board", image.data, suffix)
    store.save_board_image(exam_id, path)
    return {"image_path": path}


@router.post("/{exam_id}/submit")
def submit_exam(
    exam_id: str,
    bank: Bank,
    store: Store,
    services: Annotated[Services, Depends(get_services)],
    body: SubmitPayload | None = None,
) -> SubmitOut:
    exam = _exam_or_404(store, exam_id)
    if exam.status != "in_progress":
        raise HTTPException(status.HTTP_409_CONFLICT, "这场考试已经交过卷了")
    if body is not None and body.board_image:
        image = inline_image(body.board_image)
        suffix = "png" if image.media_type == "image/png" else "jpg"
        path = bank.save_answer_image(f"exam:{exam_id}:board", image.data, suffix)
        store.save_board_image(exam_id, path)
    questions = store.questions(exam_id)
    answers = store.answers(exam_id)
    keys = store.keys(exam_id)
    pending: list[PendingQuestion] = []
    unscored: list[PendingQuestion] = []
    for question in questions:
        answer = answers.get(question.id)
        if is_choice(question.kind):
            key = keys.get(question.id)
            # 行为上报会给「只看过、没作答」的题留一行全空记录；选择题按 choice 判断是否作答
            # （_given 对 None 返回空、_record_choice_mastery 也会跳过），不要用行是否存在判断。
            correct = _judge(question, answer, key)
            if correct is None:
                unscored.append(_pending(question))
                store.save_result(exam_id, question.id, correct=None, score=None, grade=None)
                continue
            score = question.score if correct else 0.0
            store.save_result(exam_id, question.id, correct=correct, score=score, grade=None)
            _record_choice_mastery(services.learning, exam, question, answer, key, correct)
            continue
        # 主观题：空着就是 0 分，写了就等批改。
        if answer is None or not _has_answer(answer):
            store.save_result(exam_id, question.id, correct=None, score=0.0, grade=None)
        else:
            pending.append(_pending(question))
            store.save_result(exam_id, question.id, correct=None, score=None, grade=None)
    score = _total(store.answers(exam_id))
    store.submit(exam_id, score=score)
    # 没有待批的主观题（全选择、主观题都空着）：交卷即完成，不然永远停在「待批改」。
    if not pending:
        store.mark_graded(exam_id, score=score)
    updated = _exam_or_404(store, exam_id)
    return SubmitOut(
        exam=_exam_out(updated),
        pending=pending,
        unscored=unscored,
        late=_late(updated),
    )


@router.post("/{exam_id}/grade")
async def grade_exam(
    exam_id: str,
    request: Request,
    services: Annotated[Services, Depends(get_services)],
    bank: Bank,
    store: Store,
) -> GradeOut:
    test = _exam_or_404(store, exam_id)
    if test.status == "in_progress":
        raise HTTPException(status.HTTP_409_CONFLICT, "先交卷再批改")
    questions = store.questions(exam_id)
    answers = store.answers(exam_id)
    pending = _pending_list(questions, answers)
    if not pending:
        return GradeOut(exam=_exam_out(test), graded=None, pending=[], remaining=0)
    target = pending[0]
    # 同一道题刚批过又批一遍多半是连点或重试；和练习的批改共用限流器，键带上考试 id。
    if not request.app.state.grade_limiter.allow(f"{exam_id}:{target.question_id}"):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "这道题刚批改过，稍等一下")
    question = next(item for item in questions if item.id == target.question_id)
    answer = answers[question.id]
    full = bank.question(question.id)
    if full is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "这道题在题库里找不到了")
    section = bank.section(question.section_id)
    settings = services.settings
    image = _answer_image_of(bank, answer, settings.llm_vision)
    model_settings = quick_model_settings(settings, session_id_for(f"exam-grade:{exam_id}"))
    try:
        async with asyncio.timeout(grading.GRADE_TIMEOUT):
            rubric = await rubric_for(
                bank, full, section, services.tutor_agent.model, model_settings
            )
            graded = await grading.grade(
                model=services.tutor_agent.model,
                question=full,
                section=section,
                rubric=rubric,
                text=answer.text,
                image=image,
                question_images=question_images(bank, full, settings.llm_vision),
                model_settings=model_settings,
            )
    except TimeoutError as error:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "批改超时了，请稍后再试"
        ) from error
    except grading.GradeUnavailable as error:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(error)) from error
    correct, rating = grading.outcome(graded.score, graded.max_score)
    record = grade_record(graded, rubric, concept=full.topic, evidence="direct", correct=correct)
    _save_exam_attempt(bank, exam_id, question, answer, graded, record, correct)
    _record_text_mastery(services.learning, test, question, full, answer, graded, correct, rating)
    store.save_result(exam_id, question.id, correct=correct, score=graded.score, grade=record)
    remaining = _pending_list(questions, store.answers(exam_id))
    score = _total(store.answers(exam_id))
    if remaining:
        store.update_score(exam_id, score=score)
    else:
        store.mark_graded(exam_id, score=score)
    return GradeOut(
        exam=_exam_out(_exam_or_404(store, exam_id)),
        graded=ExamGradeOut(
            question_id=question.id,
            number=question.number,
            score=graded.score,
            max_score=graded.max_score,
            correct=correct,
            summary=graded.summary,
        ),
        pending=remaining,
        remaining=len(remaining),
    )


@router.post("/{exam_id}/observation")
async def observe_exam(
    exam_id: str,
    services: Annotated[Services, Depends(get_services)],
    bank: Bank,
    store: Store,
    body: ObservationRequest | None = None,
) -> ObservationOut:
    """交卷后把行为数据交给模型写一段观察，存进考试并追加一条记忆。"""
    exam = _exam_or_404(store, exam_id)
    if exam.status == "in_progress":
        raise HTTPException(status.HTTP_409_CONFLICT, "交卷后才能生成行为观察")
    existing = observations.as_view(exam.observation)
    if existing is not None and not (body and body.regenerate):
        return ObservationOut(**existing.model_dump())
    questions = store.questions(exam_id)
    answers = store.answers(exam_id)
    prompt = observations.build_prompt(exam, questions, answers, store.keys(exam_id))
    settings = services.settings
    try:
        text = await observations.generate(
            services.tutor_agent.model,
            prompt,
            quick_model_settings(settings, session_id_for(f"exam-observe:{exam_id}")),
            board_image=_exam_board_image(bank, exam, settings.llm_vision),
        )
    except observations.ObservationUnavailable as error:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(error)) from error
    store.save_observation_summary(exam_id, text)
    if services.memory is not None:
        try:
            services.memory.add_note(observations.memory_note(exam.title, text), kind="habit")
        except (sqlite3.Error, OSError, ValueError):
            logger.warning("考试观察没能写进记忆", exc_info=True)
    updated = _exam_or_404(store, exam_id)
    view = _observation_out(updated)
    if view is None:  # 刚写进去却读不出来只可能是库被删了
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "观察没能保存")
    return view


def _exam_board_image(bank: BankStore, exam: ExamRow, vision: bool) -> BinaryContent | None:
    """草稿画板截图只在模型能看图时交给观察；读不到、格式不对就当没有。"""
    if not vision or not exam.board_image:
        return None
    target = bank.resolve_asset(exam.board_image)
    if target is None:
        return None
    media_type = IMAGE_SUFFIXES.get(target.suffix.lower())
    if media_type is None:
        return None
    try:
        data = target.read_bytes()
    except OSError:
        return None
    if len(data) > grading.MAX_ANSWER_IMAGE_BYTES:
        return None
    return BinaryContent(data=data, media_type=media_type)


@router.get("/{exam_id}/result")
def get_result(exam_id: str, store: Store) -> ResultOut:
    exam = _exam_or_404(store, exam_id)
    if exam.status == "in_progress":
        raise HTTPException(status.HTTP_409_CONFLICT, "交卷后才能看成绩")
    questions = store.questions(exam_id)
    answers = store.answers(exam_id)
    keys = store.keys(exam_id)
    pending = _pending_list(questions, answers)
    unscored = [
        _pending(question)
        for question in questions
        if is_choice(question.kind)
        and question.id in answers
        and answers[question.id].correct is None
    ]
    by_kind: dict[str, KindScore] = {}
    by_topic: dict[str, TopicScore] = {}
    lost: dict[str, float] = {}
    mistakes: list[MistakeOut] = []
    choice_score = choice_max = text_score = text_max = 0.0
    total = 0.0
    for question in questions:
        answer = answers.get(question.id)
        score = answer.score if answer is not None and answer.score is not None else 0.0
        total += score
        if is_choice(question.kind):
            choice_score += score
            choice_max += question.score
        else:
            text_score += score
            text_max += question.score
        entry = by_kind.setdefault(
            question.kind,
            KindScore(kind=question.kind, questions=0, score=0.0, max=0.0, correct=0),
        )
        entry.questions += 1
        entry.score = round(entry.score + score, 2)
        entry.max = round(entry.max + question.score, 2)
        entry.correct += 1 if answer is not None and answer.correct else 0
        topic = by_topic.setdefault(
            question.topic, TopicScore(topic=question.topic, questions=0, score=0.0, max=0.0)
        )
        topic.questions += 1
        topic.score = round(topic.score + score, 2)
        topic.max = round(topic.max + question.score, 2)
        lost[question.topic] = round(lost.get(question.topic, 0.0) + question.score - score, 2)
        if answer is not None and answer.score is not None and _lost(answer.score, question.score):
            mistakes.append(_mistake(question, answer, keys.get(question.id)))
    return ResultOut(
        exam=_exam_out(exam),
        score=round(total, 2),
        total_score=exam.total_score,
        choice_score=round(choice_score, 2),
        choice_max=round(choice_max, 2),
        text_score=round(text_score, 2),
        text_max=round(text_max, 2),
        by_kind=list(by_kind.values()),
        by_topic=sorted(by_topic.values(), key=lambda item: (-item.max, item.topic)),
        compare=_compare(store, exam, questions, answers),
        timing=_timing(questions, answers),
        mistakes=mistakes,
        pending=pending,
        unscored=unscored,
        observation=_observation_out(exam),
        behaviors=_behaviors(questions, answers),
    )


def _observation_out(exam: ExamRow) -> ObservationOut | None:
    view = observations.as_view(exam.observation)
    return ObservationOut(**view.model_dump()) if view is not None else None


def _behaviors(questions: list[ExamQuestion], answers: dict[str, ExamAnswer]) -> list[BehaviorOut]:
    out: list[BehaviorOut] = []
    for question in questions:
        answer = answers.get(question.id)
        if answer is None or answer.observation is None:
            continue
        try:
            behavior = observations.ExamBehavior.model_validate(answer.observation)
        except ValueError:
            continue
        out.append(BehaviorOut(question_id=question.id, number=question.number, behavior=behavior))
    return out


@router.delete("/{exam_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_exam(exam_id: str, store: Store) -> Response:
    if not store.delete(exam_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这场考试")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{exam_id}/export.docx")
def export_exam(
    exam_id: str,
    bank: Bank,
    store: Store,
    answers: Annotated[int, Query(ge=0, le=1)] = 0,
) -> Response:
    exam = _exam_or_404(store, exam_id)
    if answers and exam.status == "in_progress":
        raise HTTPException(status.HTTP_409_CONFLICT, "交卷后才能导出答案卷")
    questions = store.questions(exam_id)
    sections: dict[str, SectionRow] = {}
    for question in questions:
        if question.section_id in sections:
            continue
        section = bank.section(question.section_id)
        if section is not None:
            sections[question.section_id] = section
    content = build_exam_docx(
        exam=exam,
        questions=questions,
        sections=sections,
        keys=store.keys(exam_id) if answers else None,
        resolve_asset=bank.resolve_asset,
        with_answers=bool(answers),
    )
    filename = f"exam-{exam_id}.docx"
    return Response(
        content=content,
        media_type=DOCX_MEDIA,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _sections(bank: BankStore, questions: list[ExamQuestion]) -> list[SectionOut]:
    """按卷面顺序分组：同一份材料的小题放回同一个大题里。"""
    grouped: dict[str, list[QuestionOut]] = {}
    for question in questions:
        grouped.setdefault(question.section_id, []).append(question_out(public_of(question)))
    sections: list[SectionOut] = []
    for section_id, items in grouped.items():
        row = bank.section(section_id)
        sections.append(
            SectionOut(
                id=section_id,
                idx=row.idx if row is not None else 0,
                title=row.title if row is not None else "",
                kind=row.kind if row is not None else items[0].kind,
                score=row.score if row is not None else None,
                material=row.material if row is not None else None,
                instructions=row.instructions if row is not None else None,
                questions=items,
            )
        )
    return sections


def _answer_out(answer: ExamAnswer) -> AnswerOut:
    return AnswerOut(
        question_id=answer.question_id,
        choice=answer.choice,
        text=answer.text,
        image_path=answer.image_path,
        elapsed_ms=answer.elapsed_ms,
        observation=answer.observation,
    )


def _check_choice(choice: int | list[int] | None, question: ExamQuestion) -> int | list[int] | None:
    if choice is None:
        return None
    if not is_choice(question.kind):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "这道题不是选择题")
    if not question.options:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "这道题的选项在原图里，暂时不能在这里作答"
        )
    indices = [choice] if isinstance(choice, int) else choice
    if not indices:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "至少要选一个选项")
    for index in indices:
        if not 0 <= index < len(question.options):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"选项下标越界：{index}")
    unique = sorted(set(indices))
    return unique[0] if isinstance(choice, int) else unique


def _judge(
    question: ExamQuestion, answer: ExamAnswer | None, key: QuestionKey | None
) -> bool | None:
    """选择题在交卷时判；没有作答算错，没有参考答案返回 None（不计分）。"""
    correct_choices: set[int] = set(answer_choices(key.answer)) if key is not None else set()
    if not correct_choices:
        return None
    given = set(_given(question, answer))
    return given == correct_choices


def _given(question: ExamQuestion, answer: ExamAnswer | None) -> list[int]:
    if answer is None or answer.choice is None:
        return []
    raw = answer.choice if isinstance(answer.choice, list) else [answer.choice]
    return [index for index in raw if 0 <= index < len(question.options)]


def _concept(exam: ExamRow, question: ExamQuestion) -> str:
    """掌握度的知识点名：题目的考点，没有就用科目显示名（和练习路径一致）。"""
    return (question.topic or SUBJECTS.get(exam.subject, exam.subject))[:MAX_CONCEPT_CHARS]


def _exam_tool_call_id(exam_id: str, question: ExamQuestion) -> str:
    return f"exam:{exam_id}:{question.id}"


def _record_choice_mastery(
    learning: LearningStore | None,
    exam: ExamRow,
    question: ExamQuestion,
    answer: ExamAnswer | None,
    key: QuestionKey | None,
    correct: bool | None,
) -> None:
    """选择题交卷时也记掌握度；没作答的题等于跳过，不记。成绩页仍只读 exam_answers。"""
    if learning is None or answer is None or answer.choice is None or correct is None:
        return
    given = _given(question, answer)
    correct_choices = answer_choices(key.answer) if key is not None else ()
    snapshot = (
        None
        if correct or key is None
        else snapshot_of(
            stem=question.stem,
            options=question.options,
            explanation=key.explanation or key.solution or "",
            given=given,
            correct_choices=correct_choices,
        )
    )
    try:
        learning.record_quiz(
            _exam_tool_call_id(exam.id, question),
            _concept(exam, question),
            correct,
            answer.elapsed_ms,
            snapshot=snapshot,
        )
    except (sqlite3.Error, OSError, ValueError):
        logger.warning("考试作答没能记进学习存储", exc_info=True)


def _record_text_mastery(
    learning: LearningStore | None,
    exam: ExamRow,
    question: ExamQuestion,
    full: Question,
    answer: ExamAnswer,
    graded: grading.Graded,
    correct: bool,
    rating: fsrs.Rating,
) -> None:
    """主观题批改完按得分率记掌握度（评级由 grading.outcome 定），低分进错题本。"""
    if learning is None:
        return
    mistake = (
        None
        if correct
        else TextMistake(
            question=full.stem,
            answer=grading.reference_answer(full),
            choice=(answer.text or "").strip() or "（只交了图片）",
            explanation=graded.summary,
        )
    )
    try:
        learning.record_quiz(
            _exam_tool_call_id(exam.id, question),
            _concept(exam, question),
            correct,
            answer.elapsed_ms,
            rating=rating,
            text_mistake=mistake,
        )
    except (sqlite3.Error, OSError, ValueError):
        logger.warning("考试批改没能记进学习存储", exc_info=True)


def _has_answer(answer: ExamAnswer) -> bool:
    return bool((answer.text or "").strip() or answer.image_path)


def _pending(question: ExamQuestion) -> PendingQuestion:
    return PendingQuestion(
        question_id=question.id,
        number=question.number,
        kind=question.kind,
        score=question.score,
    )


def _pending_list(
    questions: list[ExamQuestion], answers: dict[str, ExamAnswer]
) -> list[PendingQuestion]:
    """已作答、还没批改的主观题。"""
    return [
        _pending(question)
        for question in questions
        if not is_choice(question.kind)
        and question.id in answers
        and answers[question.id].score is None
        and _has_answer(answers[question.id])
    ]


def _total(answers: dict[str, ExamAnswer]) -> float:
    return round(sum(answer.score for answer in answers.values() if answer.score is not None), 2)


def _lost(score: float, maximum: float) -> bool:
    return score < maximum - TOLERANCE


def _mistake(question: ExamQuestion, answer: ExamAnswer, key: QuestionKey | None) -> MistakeOut:
    return MistakeOut(
        question_id=question.id,
        number=question.number,
        kind=question.kind,
        topic=question.topic,
        stem=question.stem,
        options=list(question.options),
        images=list(question.images),
        choice=answer.choice,
        answer=key.answer if key is not None else {},
        explanation=key.explanation if key is not None else None,
        solution=key.solution if key is not None else None,
        score=answer.score or 0.0,
        max_score=question.score,
    )


def _timing(questions: list[ExamQuestion], answers: dict[str, ExamAnswer]) -> Timing:
    items = [
        TimeItem(
            question_id=question.id,
            number=question.number,
            elapsed_ms=answers[question.id].elapsed_ms if question.id in answers else None,
        )
        for question in questions
    ]
    known = [item.elapsed_ms for item in items if item.elapsed_ms is not None]
    total = sum(known)
    return Timing(
        total_ms=total,
        answered=len(known),
        average_ms=int(total / len(known)) if known else 0,
        items=items,
    )


def _compare(
    store: ExamStore, exam: ExamRow, questions: list[ExamQuestion], answers: dict[str, ExamAnswer]
) -> list[TopicCompare]:
    """本次考试各考点的题数和得分，对照近十年真题里同名考点的占比。"""
    if not questions:
        return []
    latest = max(question.year for question in questions)
    history = store.topic_share(exam.subject, since=latest - assembly.HISTORY_YEARS + 1)
    history_total = sum(history.values())
    counts = Counter(question.topic for question in questions)
    lost: dict[str, float] = {}
    for question in questions:
        answer = answers.get(question.id)
        score = answer.score if answer is not None and answer.score is not None else 0.0
        lost[question.topic] = round(lost.get(question.topic, 0.0) + question.score - score, 2)
    out = [
        TopicCompare(
            topic=topic,
            exam_questions=count,
            exam_share=round(count / len(questions), 4),
            history_questions=history.get(topic, 0),
            history_share=round(history.get(topic, 0) / history_total, 4) if history_total else 0.0,
            lost=lost.get(topic, 0.0),
        )
        for topic, count in counts.items()
    ]
    return sorted(out, key=lambda item: (-item.lost, item.topic))


def _answer_image_of(bank: BankStore, answer: ExamAnswer, vision: bool) -> BinaryContent | None:
    if not answer.image_path:
        return None
    if not vision:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "当前配置的模型不能看图，这道题的图片答案没法批改"
        )
    target = bank.resolve_asset(answer.image_path)
    if target is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "这道题的答案图片找不到了")
    media_type = IMAGE_SUFFIXES.get(target.suffix.lower())
    if media_type is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "答案图片的格式不支持批改")
    try:
        data = target.read_bytes()
    except OSError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "答案图片读不出来") from error
    return BinaryContent(data=data, media_type=media_type)


def _save_exam_attempt(
    bank: BankStore,
    exam_id: str,
    question: ExamQuestion,
    answer: ExamAnswer,
    graded: grading.Graded,
    record: dict[str, Any],
    correct: bool,
) -> None:
    """批改结果也写进题库的作答存档（和练习共用 `attempts`，幂等靠 id）。"""
    with contextlib.suppress(sqlite3.Error, OSError):
        bank.save_attempt(
            Attempt(
                id=f"exam:{exam_id}:{question.id}",
                question_id=question.id,
                mode="exam",
                exam_id=exam_id,
                choice=None,
                text=answer.text,
                image_path=answer.image_path,
                elapsed_ms=answer.elapsed_ms,
                viewed_answer=False,
                correct=correct,
                score=graded.score,
                max_score=graded.max_score,
                grade=record,
                created_at=_now().isoformat(timespec="seconds"),
            ),
            overwrite=True,
        )
