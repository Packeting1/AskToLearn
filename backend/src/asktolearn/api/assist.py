"""老师提示：学生卡住、连错、犹豫或计划逾期时，后台要一句具体的提示。

不落库、不进历史：失败了就什么都不显示，不能打断学生正在做的事。
"""

import logging
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from asktolearn.agents.context import (
    ClientContext,
    LearningState,
    ViewState,
    describe_context,
)
from asktolearn.agents.prompts import ASSIST_INSTRUCTIONS
from asktolearn.api.auth import require_access_token
from asktolearn.api.deps import get_services
from asktolearn.runtime import Services
from asktolearn.services.llm import quick_model_settings, run_once, session_id_for

logger = logging.getLogger(__name__)

router = APIRouter(dependencies=[Depends(require_access_token)])

ASSIST_MIN_INTERVAL = 1.5
ASSIST_TIMEOUT = 8.0
MAX_HINT_CHARS = 80
# 模型认为没有把握时的回复；以它开头就当没有提示。
NO_HINT = "OK"

TRIGGER_LABELS = {
    "hint_request": "学生主动要提示",
    "stuck_question": "卡在一道题上",
    "repeated_wrong": "同一知识点反复答错",
    "hesitation": "在选项之间犹豫",
    "overdue_plan": "计划有逾期",
    "exam_soon": "考试临近",
    "returning": "隔了几天回来",
    "selection_confusion": "对选中的一段话没懂",
    "save_failed": "保存失败",
}


class AssistRequest(BaseModel):
    trigger: Literal[
        "hint_request",
        "stuck_question",
        "repeated_wrong",
        "hesitation",
        "overdue_plan",
        "exam_soon",
        "returning",
        "selection_confusion",
        "save_failed",
    ]
    level: int = Field(default=1, ge=1, le=3)
    question: str | None = Field(default=None, max_length=2000)
    options: list[Annotated[str, Field(max_length=300)]] = Field(
        default_factory=list, max_length=8
    )
    concept: str | None = Field(default=None, max_length=30)
    elapsed_ms: int | None = Field(default=None, ge=0)
    excerpt: str | None = Field(default=None, max_length=1000)
    view: ViewState | None = None
    learning: LearningState | None = None


class AssistResponse(BaseModel):
    hint: str | None


def _build_prompt(body: AssistRequest) -> str:
    lines = [
        f"触发场景：{body.trigger}（{TRIGGER_LABELS[body.trigger]}）",
        f"提示级别：{body.level}",
    ]
    scene = describe_context(ClientContext(view=body.view, learning=body.learning))
    if scene:
        lines.append(scene)
    if body.question:
        lines.append(f"题目：{body.question}")
    if body.options:
        options = "；".join(
            f"{chr(ord('A') + index)}. {option}" for index, option in enumerate(body.options)
        )
        lines.append(f"选项：{options}")
    if body.concept:
        lines.append(f"考点：{body.concept}")
    if body.elapsed_ms is not None:
        lines.append(f"已经停留：{body.elapsed_ms // 1000} 秒")
    if body.excerpt:
        lines.append(f"选中的片段：{body.excerpt}")
    return "\n".join(lines)


def _clean_hint(text: str) -> str | None:
    hint = text.strip()
    if not hint or hint.upper().startswith(NO_HINT):
        return None
    return hint[:MAX_HINT_CHARS].rstrip()


@router.post("/assist")
async def assist(
    body: AssistRequest,
    request: Request,
    services: Annotated[Services, Depends(get_services)],
) -> AssistResponse:
    if not request.app.state.assist_limiter.allow():
        return AssistResponse(hint=None)
    try:
        output = await run_once(
            services.tutor_agent.model,
            instructions=ASSIST_INSTRUCTIONS,
            prompt=_build_prompt(body),
            model_settings=quick_model_settings(
                services.settings, session_id_for("assist")
            ),
            max_wait=ASSIST_TIMEOUT,
        )
    except Exception as error:  # 提示是锦上添花：超时、模型出错都当作没有提示
        logger.warning("老师提示生成失败（%s）：%s", body.trigger, error)
        return AssistResponse(hint=None)
    return AssistResponse(hint=_clean_hint(output))
