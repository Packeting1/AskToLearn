"""学习接口：知识点掌握度、错题本、作答记录、学习分析和学生画像。

和 `/memory` 一样走访问令牌，记忆没开启时返回 501；路由是同步函数，SQLite 等锁不堵事件循环。
"""

import dataclasses
import logging
import sqlite3
from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, Field

from asktolearn.api.auth import require_access_token
from asktolearn.api.deps import get_services
from asktolearn.bank.store import BankMissing, BankStore
from asktolearn.runtime import Services
from asktolearn.services.learning import (
    PROFILE_KEYS,
    AddedConcept,
    AnswerRecord,
    Concept,
    Insights,
    LearningStats,
    LearningStore,
    Mistake,
    ProfileItem,
    local_offset_minutes,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/learning", dependencies=[Depends(require_access_token)])

LIST_LIMIT = 20
MISTAKE_LIMIT = 200
ANSWER_LIMIT = 50
MAX_TIMEZONE_MINUTES = 14 * 60


class LearningView(BaseModel):
    due: list[Concept]
    due_total: int  # 不受 LIST_LIMIT 限制
    weak: list[Concept]
    recent: list[Concept]
    stats: LearningStats
    profile: list[ProfileItem]
    exam_days_left: int | None


class AnswersView(BaseModel):
    items: list[AnswerRecord]
    total: int


class ConceptPayload(BaseModel):
    name: str


class ProfilePayload(BaseModel):
    value: str  # 空（或只有空白）表示清除这一项


class MistakeList(BaseModel):
    mistakes: list[Mistake]
    open_total: int


class RedoPayload(BaseModel):
    choice: int
    elapsed_ms: int | None = Field(default=None, ge=0)


class RedoResult(BaseModel):
    correct: bool


def _get_learning(services: Annotated[Services, Depends(get_services)]) -> LearningStore:
    if services.learning is None:
        raise HTTPException(status.HTTP_501_NOT_IMPLEMENTED, "后端没有开启记忆功能")
    return services.learning


class ClearData(BaseModel):
    categories: set[Literal["learning", "mistakes", "plan"]] = Field(min_length=1)


@router.post("/clear", status_code=204)
def clear_data(body: ClearData, learning: Annotated[LearningStore, Depends(_get_learning)]) -> None:
    learning.clear_categories(set(body.categories))


def _check_key(key: str) -> None:
    if key not in PROFILE_KEYS:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这一项画像")


# 错题的 id 就是记掌握度用的 tool_call_id：考试是 exam:<考试 id>:<题目 id>，
# 练习的批改和作答是 grade:<作答 id> / bank:<作答 id>，聊天里自编的题没有前缀。
EXAM_PREFIX = "exam:"
ATTEMPT_PREFIXES = ("grade:", "bank:")


def _attempt_ref(mistake_id: str) -> str | None:
    """错题 id 里带的题库作答 id（`grade:` / `bank:` 前缀）；其它来源没有。"""
    for prefix in ATTEMPT_PREFIXES:
        if mistake_id.startswith(prefix):
            return mistake_id[len(prefix) :]
    return None


def _attempt_question_ids(bank: BankStore | None, mistake_ids: Sequence[str]) -> dict[str, str]:
    """一次查完这些错题对应的题目 id；题库没导入、查不到、老库都只当没有，不报错。"""
    refs = [ref for ref in map(_attempt_ref, mistake_ids) if ref]
    if bank is None or not refs:
        return {}
    try:
        return bank.attempt_question_ids(refs)
    except (BankMissing, sqlite3.Error, OSError):
        logger.warning("错题对不回题目：读作答存档失败", exc_info=True)
        return {}


def _question_id(mistake_id: str, question_ids: Mapping[str, str]) -> str | None:
    if mistake_id.startswith(EXAM_PREFIX):
        _, _, question_id = mistake_id[len(EXAM_PREFIX) :].partition(":")
        return question_id or None
    ref = _attempt_ref(mistake_id)
    return question_ids.get(ref) if ref else None


@router.get("")
def get_learning(learning: Annotated[LearningStore, Depends(_get_learning)]) -> LearningView:
    return LearningView(
        due=learning.due(LIST_LIMIT),
        due_total=learning.due_total(),
        weak=learning.weak(LIST_LIMIT),
        recent=learning.recent(LIST_LIMIT),
        stats=learning.stats(),
        profile=learning.profile(),
        exam_days_left=learning.days_left(),
    )


@router.get("/answers")
def get_answers(
    learning: Annotated[LearningStore, Depends(_get_learning)],
    concept: str | None = None,
    correct: bool | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = ANSWER_LIMIT,
    before: str | None = None,
) -> AnswersView:
    """作答记录，新的在前。`before` 是上一页最早一条的时间，用来往下翻。"""
    moment = None
    if before is not None:
        try:
            moment = datetime.fromisoformat(before)
        except ValueError as error:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT, "before 不是 ISO 时间"
            ) from error
    items, total = learning.answers(concept=concept, correct=correct, limit=limit, before=moment)
    return AnswersView(items=items, total=total)


@router.get("/insights")
def get_insights(
    learning: Annotated[LearningStore, Depends(_get_learning)],
    tz: Annotated[int | None, Query(ge=-MAX_TIMEZONE_MINUTES, le=MAX_TIMEZONE_MINUTES)] = None,
) -> Insights:
    """`tz` 是学生时区相对 UTC 的偏移（分钟，东为正）；缺省按服务器本地时区分天。"""
    offset = local_offset_minutes() if tz is None else tz
    return learning.insights(offset)


@router.post("/concepts")
def add_concept(
    body: ConceptPayload,
    response: Response,
    learning: Annotated[LearningStore, Depends(_get_learning)],
) -> AddedConcept:
    """把一个知识点加进复习：今天就到期。已经有的不改统计，只把复习提前。"""
    try:
        added = learning.add_for_review(body.name)
    except ValueError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from error
    response.status_code = status.HTTP_201_CREATED if added.created else status.HTTP_200_OK
    return added


@router.delete("/concepts/{name:path}", status_code=status.HTTP_204_NO_CONTENT)
def delete_concept(name: str, learning: Annotated[LearningStore, Depends(_get_learning)]) -> None:
    if not learning.delete_concept(name):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这个知识点")


@router.get("/mistakes")
def get_mistakes(
    learning: Annotated[LearningStore, Depends(_get_learning)],
    services: Annotated[Services, Depends(get_services)],
) -> MistakeList:
    mistakes = learning.mistakes(MISTAKE_LIMIT)
    question_ids = _attempt_question_ids(services.bank, [mistake.id for mistake in mistakes])
    return MistakeList(
        mistakes=[
            dataclasses.replace(mistake, question_id=_question_id(mistake.id, question_ids))
            for mistake in mistakes
        ],
        open_total=learning.open_mistakes(),
    )


@router.post("/mistakes/{mistake_id}/answer")
def answer_mistake(
    mistake_id: str, body: RedoPayload, learning: Annotated[LearningStore, Depends(_get_learning)]
) -> RedoResult:
    try:
        correct = learning.answer_mistake(mistake_id, body.choice, body.elapsed_ms)
    except ValueError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from error
    if correct is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这道错题")
    return RedoResult(correct=correct)


@router.delete("/mistakes/{mistake_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_mistake(
    mistake_id: str, learning: Annotated[LearningStore, Depends(_get_learning)]
) -> None:
    if not learning.delete_mistake(mistake_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这道错题")


@router.put("/profile/{key}")
def set_profile(
    key: str, body: ProfilePayload, learning: Annotated[LearningStore, Depends(_get_learning)]
) -> ProfileItem:
    _check_key(key)
    try:
        return learning.set_profile(key, body.value)
    except ValueError as error:  # 太长
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from error


@router.delete("/profile/{key}", status_code=status.HTTP_204_NO_CONTENT)
def clear_profile(key: str, learning: Annotated[LearningStore, Depends(_get_learning)]) -> None:
    _check_key(key)
    learning.clear_profile(key)
