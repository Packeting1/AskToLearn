"""学习计划接口。和 `/memory` 一样走访问令牌，记忆没开启时返回 501。"""

from datetime import date, datetime, time
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel

from asktolearn.api.auth import require_access_token
from asktolearn.api.deps import get_services
from asktolearn.runtime import Services
from asktolearn.services.plan import Day, PlanFull, PlanItem, PlanStore, Text

router = APIRouter(prefix="/plan", dependencies=[Depends(require_access_token)])


class PlanView(BaseModel):
    items: list[PlanItem]
    today: str
    exam_days_left: int | None


class NewItem(BaseModel):
    day: Day
    text: Text


class ItemPatch(BaseModel):
    done: bool | None = None
    text: Text | None = None
    day: Day | None = None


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
        return plan.add(body.day, body.text)
    except PlanFull as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "计划满了，先删一些") from error


@router.patch("/{item_id}")
def update_item(item_id: int, body: ItemPatch, plan: Plan) -> PlanItem:
    item = plan.update(item_id, **body.model_dump())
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
