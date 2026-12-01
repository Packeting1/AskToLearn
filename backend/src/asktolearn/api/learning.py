"""学习接口：知识点掌握度、错题本和学生画像。

和 `/memory` 一样走访问令牌，记忆没开启时返回 501；路由是同步函数，SQLite 等锁不堵事件循环。
"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from asktolearn.api.auth import require_access_token
from asktolearn.api.deps import get_services
from asktolearn.runtime import Services
from asktolearn.services.learning import (
    PROFILE_KEYS,
    Concept,
    LearningStats,
    LearningStore,
    Mistake,
    ProfileItem,
)

router = APIRouter(prefix="/learning", dependencies=[Depends(require_access_token)])

LIST_LIMIT = 20
MISTAKE_LIMIT = 200


class LearningView(BaseModel):
    due: list[Concept]
    due_total: int  # 不受 LIST_LIMIT 限制
    weak: list[Concept]
    recent: list[Concept]
    stats: LearningStats
    profile: list[ProfileItem]
    exam_days_left: int | None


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


def _check_key(key: str) -> None:
    if key not in PROFILE_KEYS:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这一项画像")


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


@router.delete("/concepts/{name:path}", status_code=status.HTTP_204_NO_CONTENT)
def delete_concept(name: str, learning: Annotated[LearningStore, Depends(_get_learning)]) -> None:
    if not learning.delete_concept(name):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这个知识点")


@router.get("/mistakes")
def get_mistakes(learning: Annotated[LearningStore, Depends(_get_learning)]) -> MistakeList:
    return MistakeList(
        mistakes=learning.mistakes(MISTAKE_LIMIT), open_total=learning.open_mistakes()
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
