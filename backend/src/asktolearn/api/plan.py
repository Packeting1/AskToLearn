"""学习计划接口。和 `/memory` 一样走访问令牌，记忆没开启时返回 501。

计划分日计划（`scope=day`）和月计划（`scope=month`）；`done` 和 `progress` 由服务端换算，
`done=true` 就是 100%，100% 就是已完成。评估和建议由 AI 写，也可以用 PATCH 改。
"""

from datetime import date, datetime, time
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from asktolearn.api.auth import require_access_token
from asktolearn.api.deps import get_services
from asktolearn.runtime import Services
from asktolearn.services.plan import (
    Day,
    Month,
    Note,
    PlanFull,
    PlanItem,
    PlanStore,
    Scope,
    Text,
)

router = APIRouter(prefix="/plan", dependencies=[Depends(require_access_token)])


class PlanView(BaseModel):
    items: list[PlanItem]
    today: str
    exam_days_left: int | None


class NewItem(BaseModel):
    day: Day
    text: Text
    scope: Scope = "day"
    month: Month | None = None
    reuse_existing: bool = False


class ItemPatch(BaseModel):
    done: bool | None = None
    text: Text | None = None
    day: Day | None = None
    progress: Annotated[int, Field(ge=0, le=100)] | None = None
    evaluation: Note | None = None
    suggestion: Note | None = None
    month: Month | None = None


def _get_plan(services: Annotated[Services, Depends(get_services)]) -> PlanStore:
    if services.plan is None:
        raise HTTPException(status.HTTP_501_NOT_IMPLEMENTED, "后端没有开启记忆功能")
    return services.plan


Plan = Annotated[PlanStore, Depends(_get_plan)]


@router.get("")
def get_plan(
    plan: Plan,
    services: Annotated[Services, Depends(get_services)],
    today: Annotated[Day | None, Query()] = None,
) -> PlanView:
    """`today` 由客户端给（学生所在时区），缺省取服务器本地日期。"""
    day = date.fromisoformat(today) if today else date.today()
    learning = services.learning
    return PlanView(
        items=plan.view(day),
        today=day.isoformat(),
        exam_days_left=learning.days_left(datetime.combine(day, time())) if learning else None,
    )


@router.post("")
def add_item(body: NewItem, plan: Plan) -> PlanItem:
    try:
        return plan.add(
            body.day,
            body.text,
            scope=body.scope,
            month=body.month,
            reuse_existing=body.reuse_existing,
        )
    except PlanFull as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "计划满了，先删一些") from error
    except ValueError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from error


@router.patch("/{item_id}")
def update_item(item_id: int, body: ItemPatch, plan: Plan) -> PlanItem:
    if not body.model_dump(exclude_none=True):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "至少要改一项")
    try:
        item = plan.update(item_id, **body.model_dump())
    except ValueError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from error
    if item is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这一项")
    return item


@router.delete("/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_item(item_id: int, plan: Plan) -> None:
    if not plan.delete(item_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这一项")


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
def clear_items(plan: Plan) -> None:
    plan.clear()
