"""FastAPI 应用工厂。"""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

import httpx
from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from asktolearn.api import (
    accounts,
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
from asktolearn.api.auth import require_current_user
from asktolearn.bank import grading
from asktolearn.bank.store import BankMissing
from asktolearn.config import Settings, get_settings
from asktolearn.runtime import build_services, load_settings
from asktolearn.services.admin_auth import AdminAuth
from asktolearn.services.speech import SpeechToText, TextToSpeech
from asktolearn.services.users import AVATAR_DIR, AuthUnavailable, UserStore

# 识别和合成都在远程机器上跑模型，首次加载模型时会比较慢。
_SPEECH_TIMEOUT = httpx.Timeout(120.0, connect=10.0)


async def _bank_missing(_: Request, error: Exception) -> Response:
    # 题库文件不存在时是“还没导入”，不是服务端出错。
    return JSONResponse({"detail": str(error)}, status_code=404)


async def _auth_unavailable(_: Request, error: Exception) -> Response:
    return JSONResponse({"detail": str(error)}, status_code=503)


def create_app(
    settings: Settings | None = None,
    *,
    stt: SpeechToText | None = None,
    tts: TextToSpeech | None = None,
    users: UserStore | None = None,
    admin_auth: AdminAuth | None = None,
) -> FastAPI:
    """`stt` 和 `tts` 用于测试时替换远程服务；未传入时按配置创建。"""
    settings = load_settings(settings or get_settings())
    client = httpx.AsyncClient(timeout=_SPEECH_TIMEOUT)
    redis_url = settings.redis_url.get_secret_value()
    assert settings.users_path is not None  # Settings 已校验非空
    user_store = UserStore(settings.users_path, redis_url=redis_url)
    admin_password = (
        settings.admin_password.get_secret_value() if settings.admin_password is not None else None
    )
    admin_auth_built = AdminAuth(settings.admin_username, admin_password)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncGenerator[None]:
        try:
            yield
        finally:
            await client.aclose()

    app = FastAPI(title="AskToLearn", lifespan=lifespan)
    app.add_exception_handler(BankMissing, _bank_missing)
    app.add_exception_handler(AuthUnavailable, _auth_unavailable)
    app.state.http_client = client
    app.state.users = users or user_store
    app.state.admin_auth = admin_auth or admin_auth_built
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
    app.include_router(accounts.router)
    app.include_router(capabilities.router)
    # 所有学习 / 对话数据都按登录用户隔离；能力探测、账号和配置页不要求登录用户。
    user_dependencies = [Depends(require_current_user)]
    for user_router in (
        chat.router,
        classify.router,
        speech.router,
        memory.router,
        learning.router,
        drills.router,
        analysis.router,
        notebook.router,
        plan.router,
        survey.router,
        suggest.router,
        assist.router,
        board.router,
        bank.router,
        bank_exams.router,
    ):
        app.include_router(user_router, dependencies=user_dependencies)
    app.include_router(admin.page)
    app.include_router(admin.public_router)
    app.include_router(admin.router)
    app.mount("/admin/assets", StaticFiles(directory=admin.STATIC_DIR), name="admin-assets")
    # 头像文件名公开可读（只由前端 <img src> 加载）；注册时只接受这个目录里的名字。
    app.mount("/avatars", StaticFiles(directory=AVATAR_DIR), name="avatars")
    return app
