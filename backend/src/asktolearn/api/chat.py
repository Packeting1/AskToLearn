"""聊天接口：用 Vercel AI Data Stream 协议把回答流式推给前端的 `useChat`。"""

import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import replace
from typing import Annotated, Any, cast

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import ValidationError
from pydantic_ai.agent import AbstractAgent
from pydantic_ai.messages import FunctionToolCallEvent
from pydantic_ai.ui.vercel_ai import VercelAIAdapter, VercelAIEventStream
from pydantic_ai.ui.vercel_ai.request_types import FileUIPart, RequestData, UIMessage

from asktolearn.agents.context import TutorDeps, TutorOutput, parse_client_context
from asktolearn.agents.tutor import build_model_settings
from asktolearn.api.auth import require_access_token
from asktolearn.api.deps import get_services
from asktolearn.config import THINKING_LEVELS, Settings, ThinkingLevel
from asktolearn.runtime import Services
from asktolearn.services.compaction import compact_if_needed
from asktolearn.services.exercises import (
    ASK_QUESTION,
    present_history,
    record_answers,
    shuffled_quiz_args,
)

# 一次性调用的模型设置和对话 id 派生都在 `services/llm.py`；这个名字留在这里是因为
# 文档和测试从这个模块取它。
from asktolearn.services.llm import SUMMARY_THINKING as SUMMARY_THINKING
from asktolearn.services.llm import quick_model_settings, session_id_for

# 必须和前端安装的 `ai` 包主版本一致。
AI_SDK_VERSION = 7

router = APIRouter(dependencies=[Depends(require_access_token)])

PrepareMessages = Callable[[list[UIMessage]], Awaitable[list[UIMessage]]]


class _ChatEventStream(VercelAIEventStream[Any, TutorOutput]):
    """自编题的 tool input 在发给前端前洗一次牌，避免正确答案总在第一个。"""

    async def handle_function_tool_call(
        self, event: FunctionToolCallEvent
    ) -> AsyncIterator[Any]:
        if event.part.tool_name == ASK_QUESTION:
            shuffled = shuffled_quiz_args(event.part.args)
            if shuffled is not None:
                event = replace(event, part=replace(event.part, args=shuffled))
        async for chunk in super().handle_function_tool_call(event):
            yield chunk


class _ChatAdapter(VercelAIAdapter[TutorDeps, TutorOutput]):
    """派发前先处理客户端发来的历史：记作答、按需压缩、把工具输出换成模型读得懂的话。

    `dispatch_request` 在内部用请求体构建 run_input，外面拿不到；`from_request` 是它唯一的
    可改写处：run_input 已解析好、还没开始跑模型。只换 `messages`，请求体的其他字段
    （对话 id、trigger、thinking）原样保留，处理结果也不回写前端的历史。
    """

    def build_event_stream(self) -> VercelAIEventStream[Any, TutorOutput]:
        return _ChatEventStream(
            self.run_input,
            accept=self.accept,
            sdk_version=self.sdk_version,
            server_message_id=self.server_message_id,
            manage_system_prompt=self.manage_system_prompt,
        )

    @classmethod
    async def from_request(
        cls,
        request: Request,
        *,
        agent: AbstractAgent[TutorDeps, TutorOutput],
        prepare_messages: PrepareMessages | None = None,
        **kwargs: Any,
    ) -> "_ChatAdapter":
        adapter = cast("_ChatAdapter", await super().from_request(request, agent=agent, **kwargs))
        if prepare_messages is not None:
            messages = await prepare_messages(adapter.run_input.messages)
            adapter.run_input = adapter.run_input.model_copy(update={"messages": messages})
        return adapter


def check_content_length(request: Request, settings: Settings) -> None:
    declared = request.headers.get("content-length")
    limit = settings.max_chat_request_bytes
    if declared is not None and declared.isdigit() and int(declared) > limit:
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "请求太大，请减少图片数量或新开对话")


def require_inline_image(url: str) -> None:
    # 只接受内嵌的图片数据：URL 会让模型服务商或本服务去访问任意地址。
    if not url.startswith("data:image/"):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "只支持以内嵌数据发送的图片")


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
            require_inline_image(part.url)
    return run_input


def _thinking(run_input: RequestData, settings: Settings) -> ThinkingLevel | None:
    """请求体可以带 `thinking`，让前端为这一次提问选思考强度；不带就用配置里的默认值。"""
    value = (run_input.model_extra or {}).get("thinking")
    if value is None:
        return None
    if value not in THINKING_LEVELS:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"不认识的思考强度：{value}")
    if settings.llm_provider != "deepseek":
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "当前配置的模型不能调整思考强度")
    return value


@router.post("/chat")
async def chat(request: Request, services: Annotated[Services, Depends(get_services)]) -> Response:
    settings = services.settings
    check_content_length(request, settings)
    body = await request.body()
    run_input = _check_request(body, settings)
    thinking = _thinking(run_input, settings)
    session_id = session_id_for(run_input.id)
    model_settings = build_model_settings(settings, session_id, thinking)
    # 摘要不需要深想：用户选的强度（可能是最高档）会让这次多等几十秒，而它发生在响应头之前。
    summary_settings = quick_model_settings(settings, session_id)

    async def prepare_history(messages: list[UIMessage]) -> list[UIMessage]:
        # 先记作答再压缩：压缩会把较早的轮次折进摘要，之后就看不到它们的作答了。
        await asyncio.to_thread(record_answers, messages, services.learning, services.bank)
        compacted = await compact_if_needed(
            messages,
            settings,
            chat_id=run_input.id,
            model=services.tutor_agent.model,
            model_settings=summary_settings,
            store=services.summaries,
        )
        return await asyncio.to_thread(present_history, compacted, services.bank)

    response = await _ChatAdapter.dispatch_request(
        request,
        agent=services.tutor_agent,
        sdk_version=AI_SDK_VERSION,
        allowed_file_url_schemes=frozenset(),
        model_settings=model_settings,
        deps=parse_client_context((run_input.model_extra or {}).get("client_context")),
        prepare_messages=prepare_history,
    )
    # nginx 默认缓冲上游响应，不加这个头，流式回答会攒到缓冲区满或结束才一起到达。
    response.headers["X-Accel-Buffering"] = "no"
    response.headers["Cache-Control"] = "no-cache"
    return response
