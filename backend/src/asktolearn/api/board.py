"""画板旁观：学生在画板上做题时，偶尔让模型扫一眼，有明显错误才提醒一句。"""

import logging
import time
from collections.abc import Callable
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from pydantic_ai import BinaryContent

from asktolearn.api.auth import require_access_token
from asktolearn.api.chat import check_content_length, require_inline_image
from asktolearn.api.deps import get_services
from asktolearn.runtime import Services
from asktolearn.services.llm import quick_model_settings, run_once, session_id_for

logger = logging.getLogger(__name__)

router = APIRouter(dependencies=[Depends(require_access_token)])

GLANCE_MIN_INTERVAL = 10.0
GLANCE_TIMEOUT = 20.0
ALLOWED_IMAGES = ("image/png", "image/jpeg")
# 模型认为没问题时的回复；以它开头就当没有提醒。
NO_NOTE = "OK"

GLANCE_INSTRUCTIONS = f"""\
你在旁观学生在画板上做题。上下文里有学生正在做的题，通常还有 AI 给出的解答。
先自己把题做一遍，再逐行核对画板上的推导和最后一行结果：计算、符号、通分、移项、
最后答案和正确结果不一致，都算明显错误。
有错就用一句话（不超过 60 字）指出错在第几行、错在哪里，只说第一处；不要讲解，不要给完整解答。
只有画板上没有任何可核对的式子（空白、涂画）时才回复 {NO_NOTE}。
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
    # 最近几轮对话（学生的问题 + AI 的解答），旁观要拿它对照画板上的推导。
    context: str | None = Field(default=None, max_length=4000)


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

    if body.context:
        head = f"最近的对话（供对照）：\n{body.context}"
    elif body.question:
        head = f"学生正在做的题：{body.question}"
    else:
        head = "（没有给出题目）"
    prompt = [head, image]
    try:
        note = (
            await run_once(
                services.tutor_agent.model,
                instructions=GLANCE_INSTRUCTIONS,
                prompt=prompt,
                model_settings=quick_model_settings(settings, session_id_for("board-glance")),
                max_wait=GLANCE_TIMEOUT,
            )
        ).strip()
    except Exception as error:  # 旁观只是锦上添花：超时、模型出错都当作没看出问题
        logger.warning("画板旁观失败：%s", error)
        return Glance(note=None)
    return Glance(note=None if not note or note.upper().startswith(NO_NOTE) else note)
