"""聊天接口：用 Vercel AI Data Stream 协议把回答流式推给前端的 `useChat`。"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import ValidationError
from pydantic_ai.ui.vercel_ai import VercelAIAdapter
from pydantic_ai.ui.vercel_ai.request_types import FileUIPart, RequestData

from asktolearn.agents.tutor import build_model_settings
from asktolearn.api.auth import require_access_token
from asktolearn.api.deps import get_services
from asktolearn.config import Settings
from asktolearn.runtime import Services

# 必须和前端安装的 `ai` 包主版本一致。
AI_SDK_VERSION = 7

router = APIRouter(dependencies=[Depends(require_access_token)])


def _check_content_length(request: Request, settings: Settings) -> None:
    declared = request.headers.get("content-length")
    limit = settings.max_chat_request_bytes
    if declared is not None and declared.isdigit() and int(declared) > limit:
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "请求太大，请减少图片数量或新开对话")


def _check_request(body: bytes, settings: Settings) -> RequestData:
    try:
        run_input = VercelAIAdapter.build_run_input(body)
    except ValidationError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "请求格式不正确") from error

    for message in run_input.messages:
        for part in message.parts:
            if not isinstance(part, FileUIPart):
                continue
            if not settings.llm_vision:
                raise HTTPException(status.HTTP_400_BAD_REQUEST, "当前配置的模型不支持图片提问")
            # 只接受内嵌的图片数据：URL 会让模型服务商或本服务去访问任意地址。
            if not part.url.startswith("data:image/"):
                raise HTTPException(status.HTTP_400_BAD_REQUEST, "只支持以内嵌数据发送的图片")
    return run_input


def _session_id(chat_id: str) -> str:
    # 同一个对话得到同一个值；对话 id 由客户端提供，不原样转给第三方网关。
    return str(uuid.uuid5(uuid.NAMESPACE_URL, chat_id))


@router.post("/chat")
async def chat(request: Request, services: Annotated[Services, Depends(get_services)]) -> Response:
    settings = services.settings
    _check_content_length(request, settings)
    run_input = _check_request(await request.body(), settings)
    response = await VercelAIAdapter.dispatch_request(
        request,
        agent=services.tutor_agent,
        sdk_version=AI_SDK_VERSION,
        allowed_file_url_schemes=frozenset(),
        model_settings=build_model_settings(settings, _session_id(run_input.id)),
    )
    # nginx 默认缓冲上游响应，不加这个头，流式回答会攒到缓冲区满或结束才一起到达。
    response.headers["X-Accel-Buffering"] = "no"
    response.headers["Cache-Control"] = "no-cache"
    return response
