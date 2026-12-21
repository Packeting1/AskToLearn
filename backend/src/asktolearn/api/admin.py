"""配置页：在浏览器里查看、修改并测试后端配置。保存后立即生效，无需重启。

页面本身是静态文件，不含任何设置；设置通过 /admin/api 读写，密钥只会写入、不会返回。
"""

import asyncio
import base64
import io
import time
import uuid
import wave
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any, Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import HTMLResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, Field
from pydantic_ai.messages import ModelResponse, ThinkingPart

from asktolearn.agents.tutor import build_model_settings
from asktolearn.agents.web import probe_search
from asktolearn.api.auth import bearer_value
from asktolearn.api.deps import get_services
from asktolearn.bank.embeddings import EmbeddingUnavailable, embed_one
from asktolearn.config import OFFLINE_MODEL, Settings
from asktolearn.runtime import (
    SECRET_FIELDS,
    VALUE_FIELDS,
    ConfigError,
    Services,
    build_services,
    save_overrides,
    with_overrides,
)
from asktolearn.services.admin_auth import AdminAuth
from asktolearn.services.speech import SpeechServiceError

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"

_LLM_TIMEOUT_SECONDS = 90
_SEARCH_TIMEOUT_SECONDS = 30
_DEFAULT_TTS_TEXT = "你好，这是一次语音合成测试。"

# 页面只加载同源的脚本和样式，也不允许被其他网页嵌入。
_PAGE_HEADERS = {
    "Cache-Control": "no-store",
    "Content-Security-Policy": (
        "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; "
        "media-src data:; img-src 'self' data: blob:; base-uri 'none'; form-action 'none'; "
        "frame-ancestors 'none'"
    ),
}

page = APIRouter()


@page.get("/admin", include_in_schema=False)
async def admin_page() -> HTMLResponse:
    html = (STATIC_DIR / "admin.html").read_text(encoding="utf-8")
    return HTMLResponse(html, headers=_PAGE_HEADERS)


async def require_same_site(request: Request) -> None:
    """挡住别的网页借浏览器访问后台接口：跨站请求和 Origin 不匹配。"""
    host = request.headers.get("host", "")
    origin = request.headers.get("origin")
    if origin is not None and urlsplit(origin).netloc != host:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "配置页只能从它自己的页面访问")


_admin_bearer = HTTPBearer(auto_error=False)


async def require_admin(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_admin_bearer)],
) -> None:
    auth: AdminAuth | None = getattr(request.app.state, "admin_auth", None)
    token = bearer_value(request, credentials)
    if auth is None or token is None or not auth.verify(token):
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            "请先登录后台",
            headers={"WWW-Authenticate": "Bearer"},
        )


public_router = APIRouter(prefix="/admin/api", dependencies=[Depends(require_same_site)])
router = APIRouter(
    prefix="/admin/api",
    dependencies=[Depends(require_admin), Depends(require_same_site)],
)


class AdminLoginPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: str = Field(max_length=200)
    password: str = Field(max_length=500)


class AdminSessionView(BaseModel):
    token: str
    expires_in: int


@public_router.post("/login")
def admin_login(body: AdminLoginPayload, request: Request) -> AdminSessionView:
    auth: AdminAuth | None = getattr(request.app.state, "admin_auth", None)
    if auth is None or not auth.configured():
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "没有配置后台账号密码：请设置 ASKTOLEARN_ADMIN_USERNAME 和 ASKTOLEARN_ADMIN_PASSWORD",
        )
    session = auth.login(body.username, body.password)
    if session is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "后台账号或密码不正确")
    return AdminSessionView(token=session.token, expires_in=session.expires_in)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def admin_logout(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_admin_bearer)],
) -> Response:
    token = bearer_value(request, credentials)
    auth: AdminAuth | None = getattr(request.app.state, "admin_auth", None)
    if token and auth is not None:
        auth.logout(token)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


class PathInfo(BaseModel):
    """一个只能看、不能在页面上改的路径，以及它现在是否存在。不含任何密钥。"""

    path: str | None
    exists: bool
    # 最后修改时间（ISO 8601，带本机时区偏移）；不存在或读不到时是 null。
    modified_at: str | None


class ConfigView(BaseModel):
    values: dict[str, Any]
    # 只告诉页面密钥是否已设置，从不返回密钥本身。
    secrets_set: dict[str, bool]
    config_file: str | None
    # 只读信息：记忆库、摘要库、题库、素材目录和导入报告的路径与修改时间。
    # 这些路径只能在启动前用环境变量设置（见「服务与环境」），页面只展示。
    paths: dict[str, PathInfo]
    # 题库就绪（导入了试卷）才看得到导入报告，页面据此决定「刷新导入报告」能不能点。
    bank_ready: bool


class ConfigPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # 没出现的项保持当前值；空字符串表示清空（恢复为默认值）。
    values: dict[str, Any] = Field(default_factory=dict)
    # 没出现的密钥保持不变；空字符串表示清除；其他值表示替换。
    secrets: dict[str, str] = Field(default_factory=dict)


class ProbePayload(ConfigPayload):
    # 朗读测试用的文字，不填则用默认的一句话。
    text: str | None = Field(default=None, max_length=200)


class ProbeResult(BaseModel):
    ok: bool
    message: str
    detail: str | None = None
    latency_ms: int | None = None
    thinking: bool | None = None
    transcript: str | None = None
    # 嵌入服务返回的向量维度。
    dimensions: int | None = None
    audio_base64: str | None = None
    media_type: str | None = None


def _path_info(path: Path | None) -> PathInfo:
    if path is None:
        return PathInfo(path=None, exists=False, modified_at=None)
    resolved = path.resolve()
    try:
        modified = resolved.stat().st_mtime
    except OSError:
        return PathInfo(path=str(resolved), exists=False, modified_at=None)
    # 本机时区，和网页上看到的时间一致；精确到秒够用。
    stamp = datetime.fromtimestamp(modified, tz=UTC).astimezone().isoformat(timespec="seconds")
    return PathInfo(path=str(resolved), exists=True, modified_at=stamp)


def _view(settings: Settings, *, bank_ready: bool) -> ConfigView:
    return ConfigView(
        values={name: getattr(settings, name) for name in VALUE_FIELDS},
        secrets_set={name: getattr(settings, name) is not None for name in SECRET_FIELDS},
        config_file=str(settings.config_file.resolve()) if settings.config_file else None,
        paths={
            "memory": _path_info(settings.memory_path),
            "compaction": _path_info(settings.compaction_path),
            "bank": _path_info(settings.bank_path),
            "bank_assets": _path_info(settings.bank_assets),
            "bank_report": _path_info(settings.bank_report),
        },
        bank_ready=bank_ready,
    )


def _default(name: str) -> Any:
    return Settings.model_fields[name].default


def _candidate(current: Settings, payload: ConfigPayload) -> Settings:
    updates: dict[str, Any] = {}
    for name, value in payload.values.items():
        if name not in VALUE_FIELDS:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"不能修改的设置项：{name}")
        if isinstance(value, str):
            value = value.strip()
        updates[name] = _default(name) if value is None or value == "" else value
    for name, secret in payload.secrets.items():
        if name not in SECRET_FIELDS:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"不是密钥设置项：{name}")
        updates[name] = secret.strip() or None
    try:
        return with_overrides(current, updates)
    except ConfigError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from error


def _build(candidate: Settings, request: Request) -> Services:
    try:
        return build_services(candidate, request.app.state.http_client)
    except ConfigError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from error


def _bank_ready(services: Services) -> bool:
    """和 `/capabilities.bank` 同一个判据：题库文件存在且导入了试卷。"""
    return services.bank is not None and services.bank.ready()


@router.get("/config")
async def read_config(services: Annotated[Services, Depends(get_services)]) -> ConfigView:
    return _view(services.settings, bank_ready=_bank_ready(services))


@router.put("/config")
async def save_config(
    payload: ConfigPayload,
    request: Request,
    services: Annotated[Services, Depends(get_services)],
) -> ConfigView:
    candidate = _candidate(services.settings, payload)
    rebuilt = _build(candidate, request)
    try:
        save_overrides(candidate.config_file, candidate)
    except ConfigError as error:
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, str(error)) from error
    request.app.state.services = rebuilt
    return _view(candidate, bank_ready=_bank_ready(rebuilt))


def _silent_wav(seconds: int = 1, rate: int = 16000) -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(rate)
        wav.writeframes(b"\x00\x00" * rate * seconds)
    return buffer.getvalue()


def _elapsed_ms(started: float) -> int:
    return round((time.perf_counter() - started) * 1000)


async def _probe_llm(services: Services) -> ProbeResult:
    settings = services.settings
    if settings.llm_model == OFFLINE_MODEL:
        return ProbeResult(ok=True, message="当前是离线测试模型，没有连接真实模型。")
    session = str(uuid.uuid4())
    started = time.perf_counter()
    try:
        async with asyncio.timeout(_LLM_TIMEOUT_SECONDS):
            result = await services.tutor_agent.run(
                "请只回复“好”这一个字。",
                model_settings=build_model_settings(settings, session),
                output_type=str,
            )
    except TimeoutError:
        return ProbeResult(ok=False, message=f"模型在 {_LLM_TIMEOUT_SECONDS} 秒内没有回复")
    except Exception as error:  # 各厂商 SDK 的异常类型不同，这里只负责把原因展示出来
        return ProbeResult(
            ok=False, message="模型请求失败", detail=f"{type(error).__name__}: {error}"
        )
    thinking = any(
        isinstance(part, ThinkingPart)
        for message in result.new_messages()
        if isinstance(message, ModelResponse)
        for part in message.parts
    )
    return ProbeResult(
        ok=True,
        message=f"模型可用，回复：{result.output.strip()[:80]}",
        latency_ms=_elapsed_ms(started),
        thinking=thinking,
    )


async def _probe_stt(services: Services) -> ProbeResult:
    if services.stt is None:
        return ProbeResult(ok=False, message="没有配置语音识别：地址和模型都是空的")
    started = time.perf_counter()
    try:
        transcript = await services.stt.transcribe(_silent_wav(), content_type="audio/wav")
    except SpeechServiceError as error:
        return ProbeResult(ok=False, message=str(error), detail=error.detail)
    return ProbeResult(
        ok=True,
        message="语音识别服务可用（用一秒静音测试）",
        latency_ms=_elapsed_ms(started),
        transcript=transcript,
    )


async def _probe_tts(services: Services, text: str | None) -> ProbeResult:
    if services.tts is None:
        return ProbeResult(ok=False, message="没有配置语音合成：地址和模型都是空的")
    text = text or _DEFAULT_TTS_TEXT
    started = time.perf_counter()
    try:
        # 先取一份完整音频给页面试听，再走一遍朗读实际用的流式接口。
        audio = await services.tts.synthesize(text)
        streamed = b"".join([chunk async for chunk in await services.tts.stream(text)])
    except SpeechServiceError as error:
        return ProbeResult(ok=False, message=str(error), detail=error.detail)
    if not streamed.startswith(b"RIFF"):
        return ProbeResult(ok=False, message="语音合成服务的流式输出不是 WAV 音频，朗读会失败")
    return ProbeResult(
        ok=True,
        message=f"语音合成服务可用，返回 {len(audio.data) / 1024:.0f} KB 音频",
        latency_ms=_elapsed_ms(started),
        audio_base64=base64.b64encode(audio.data).decode("ascii"),
        media_type=audio.media_type,
    )


async def _probe_web(services: Services) -> ProbeResult:
    started = time.perf_counter()
    try:
        async with asyncio.timeout(_SEARCH_TIMEOUT_SECONDS):
            links = await probe_search(services.settings, "考研 数学 大纲")
    except TimeoutError:
        return ProbeResult(ok=False, message=f"搜索在 {_SEARCH_TIMEOUT_SECONDS} 秒内没有返回")
    except Exception as error:  # 各搜索引擎的 SDK 异常类型不同，这里只负责把原因展示出来
        return ProbeResult(ok=False, message="搜索失败", detail=f"{type(error).__name__}: {error}")
    if links is None:
        return ProbeResult(ok=False, message="没有开启联网搜索：搜索引擎选的是“关闭”")
    if not links:
        return ProbeResult(ok=False, message="搜索成功但没有返回结果")
    first = links[0][1] or links[0][0]
    return ProbeResult(
        ok=True,
        message=f"联网搜索可用，返回 {len(links)} 条结果，第一条：{first[:60]}",
        latency_ms=_elapsed_ms(started),
    )


async def _probe_embedding(services: Services) -> ProbeResult:
    if services.embedder is None:
        return ProbeResult(ok=False, message="没有配置嵌入服务：地址和模型都要填")
    started = time.perf_counter()
    try:
        vector = await embed_one(services.embedder, "这是一次语义检索的嵌入测试。")
    except EmbeddingUnavailable as error:
        return ProbeResult(ok=False, message=str(error))
    return ProbeResult(
        ok=True,
        message=f"嵌入服务可用，返回 {len(vector)} 维向量（模型 {services.embedder.model}）",
        latency_ms=_elapsed_ms(started),
        dimensions=len(vector),
    )


@router.post("/test/{target}")
async def test_config(
    target: Literal["llm", "stt", "tts", "web", "embedding"],
    payload: ProbePayload,
    request: Request,
    services: Annotated[Services, Depends(get_services)],
) -> ProbeResult:
    """用页面上还没保存的设置试一次，不改变正在使用的配置。

    只采用被测服务的那一组设置，别的服务写了一半不应该让这次测试失败。
    """
    prefix = f"{target}_"
    draft = ConfigPayload(
        values={k: v for k, v in payload.values.items() if k.startswith(prefix)},
        secrets={k: v for k, v in payload.secrets.items() if k.startswith(prefix)},
    )
    candidate = _build(_candidate(services.settings, draft), request)
    if target == "llm":
        return await _probe_llm(candidate)
    if target == "stt":
        return await _probe_stt(candidate)
    if target == "web":
        return await _probe_web(candidate)
    if target == "embedding":
        return await _probe_embedding(candidate)
    return await _probe_tts(candidate, payload.text)
