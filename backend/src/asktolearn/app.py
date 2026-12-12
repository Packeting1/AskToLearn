"""FastAPI 应用工厂。"""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from asktolearn.api import (
    admin,
    analysis,
    assist,
    bank,
    bank_exams,
    board,
    capabilities,
    chat,
    classify,
    drills,
    health,
    learning,
    memory,
    notebook,
    plan,
    speech,
    suggest,
    survey,
)
from asktolearn.bank import grading
from asktolearn.bank.store import BankMissing
from asktolearn.config import Settings, get_settings
from asktolearn.runtime import build_services, load_settings
from asktolearn.services.speech import SpeechToText, TextToSpeech

# 识别和合成都在远程机器上跑模型，首次加载模型时会比较慢。
_SPEECH_TIMEOUT = httpx.Timeout(120.0, connect=10.0)


async def _bank_missing(_: Request, error: Exception) -> Response:
    # 题库文件不存在时是“还没导入”，不是服务端出错。
    return JSONResponse({"detail": str(error)}, status_code=404)


def create_app(
    settings: Settings | None = None,
    *,
    stt: SpeechToText | None = None,
    tts: TextToSpeech | None = None,
) -> FastAPI:
    """`stt` 和 `tts` 用于测试时替换远程服务；未传入时按配置创建。"""
    settings = load_settings(settings or get_settings())
    client = httpx.AsyncClient(timeout=_SPEECH_TIMEOUT)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncGenerator[None]:
        try:
            yield
        finally:
            await client.aclose()

    app = FastAPI(title="AskToLearn", lifespan=lifespan)
    app.add_exception_handler(BankMissing, _bank_missing)
    app.state.http_client = client
    app.state.glance_limiter = board.MinInterval(board.GLANCE_MIN_INTERVAL)
    app.state.analysis_limiter = board.MinInterval(analysis.ANALYSIS_MIN_INTERVAL)
    app.state.assist_limiter = board.MinInterval(assist.ASSIST_MIN_INTERVAL)
    # 按题目限流：连着批两道题是正常的，同一道题刚批完又批一遍多半是连点。
    app.state.grade_limiter = grading.QuestionLimiter(grading.GRADE_MIN_INTERVAL)
    # 配置页保存设置时整体替换，请求处理中的旧对象不受影响。
    app.state.services = build_services(settings, client, stt=stt, tts=tts)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["authorization", "content-type"],
    )
    app.include_router(health.router)
    app.include_router(capabilities.router)
    app.include_router(chat.router)
    app.include_router(classify.router)
    app.include_router(speech.router)
    app.include_router(memory.router)
    app.include_router(learning.router)
    app.include_router(drills.router)
    app.include_router(analysis.router)
    app.include_router(notebook.router)
    app.include_router(plan.router)
    app.include_router(survey.router)
    app.include_router(suggest.router)
    app.include_router(assist.router)
    app.include_router(board.router)
    app.include_router(bank.router)
    app.include_router(bank_exams.router)
    app.include_router(admin.page)
    app.include_router(admin.router)
    app.mount("/admin/assets", StaticFiles(directory=admin.STATIC_DIR), name="admin-assets")
    return app
