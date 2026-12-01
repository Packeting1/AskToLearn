"""画板旁观：学生在画板上做题时，偶尔让模型扫一眼，有明显错误才提醒一句。"""

import asyncio
import logging
import time
from collections.abc import Callable
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from pydantic_ai import Agent, BinaryContent

from asktolearn.api.auth import require_access_token
from asktolearn.api.chat import (
    check_content_length,
    quick_model_settings,
    require_inline_image,
    session_id_for,
)
from asktolearn.api.deps import get_services
from asktolearn.runtime import Services

logger = logging.getLogger(__name__)

router = APIRouter(dependencies=[Depends(require_access_token)])

GLANCE_MIN_INTERVAL = 10.0
GLANCE_TIMEOUT = 20.0
ALLOWED_IMAGES = ("image/png", "image/jpeg")
# 模型认为没问题时的回复；以它开头就当没有提醒。
NO_NOTE = "OK"

GLANCE_INSTRUCTIONS = f"""\
你在旁观学生在画板上做题。只有看到明显的计算、符号或步骤错误，才用一句话（不超过 60 字）
指出错在哪里、是什么问题；其他情况只回复 {NO_NOTE}。
没写完、看不清、与题目无关，都回复 {NO_NOTE}。不要讲解，不要给答案。
"""


class MinInterval:
    """两次放行之间至少隔 `interval` 秒。时钟可注入，测试不必真等。"""

    def __init__(self, interval: float, clock: Callable[[], float] = time.monotonic) -> None:
        self._interval = interval
        self._clock = clock
        self._last: float | None = None

    def allow(self) -> bool:
        now = self._clock()
        if self._last is not None and now - self._last < self._interval:
            return False
        self._last = now
        return True


class GlanceRequest(BaseModel):
    image: str
    question: str | None = Field(default=None, max_length=500)


class Glance(BaseModel):
    note: str | None


def _image(data_uri: str) -> BinaryContent:
    require_inline_image(data_uri)
    try:
        image = BinaryContent.from_data_uri(data_uri)
    except ValueError as error:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "图片数据不正确") from error
    if image.media_type not in ALLOWED_IMAGES:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "只支持 PNG 或 JPEG 图片")
    return image


@router.post("/board/glance")
async def glance(
    body: GlanceRequest,
    request: Request,
    services: Annotated[Services, Depends(get_services)],
) -> Glance:
    settings = services.settings
    if not settings.llm_vision:
        raise HTTPException(status.HTTP_501_NOT_IMPLEMENTED, "当前配置的模型不支持图片")
    check_content_length(request, settings)
    image = _image(body.image)
    if not request.app.state.glance_limiter.allow():
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "旁观太频繁了，稍后再试")

    prompt = [f"学生正在做的题：{body.question}" if body.question else "（没有给出题目）", image]
    agent: Agent[None, str] = Agent(services.tutor_agent.model, instructions=GLANCE_INSTRUCTIONS)
    try:
        async with asyncio.timeout(GLANCE_TIMEOUT):
            result = await agent.run(
                prompt,
                model_settings=quick_model_settings(settings, session_id_for("board-glance")),
            )
    except Exception as error:  # 旁观只是锦上添花：超时、模型出错都当作没看出问题
        logger.warning("画板旁观失败：%s", error)
        return Glance(note=None)
    note = result.output.strip()
    return Glance(note=None if not note or note.upper().startswith(NO_NOTE) else note)
