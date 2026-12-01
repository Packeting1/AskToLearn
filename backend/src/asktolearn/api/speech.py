"""语音接口：把录音转成文字（STT），把文字合成语音（TTS）。"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from asktolearn.api.auth import require_access_token
from asktolearn.api.deps import get_app_settings, get_services
from asktolearn.config import Settings
from asktolearn.runtime import Services
from asktolearn.services.speech import (
    SpeechServiceError,
    SpeechToText,
    TextToSpeech,
)

# 前端按句子请求朗读，单次文本不需要很长。
MAX_TTS_CHARS = 1000

router = APIRouter(dependencies=[Depends(require_access_token)])


class TranscriptionResult(BaseModel):
    text: str


class SpeechRequest(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TTS_CHARS)


def _get_stt(services: Annotated[Services, Depends(get_services)]) -> SpeechToText:
    if services.stt is None:
        raise HTTPException(status.HTTP_501_NOT_IMPLEMENTED, "后端没有配置语音识别服务")
    return services.stt


def _get_tts(services: Annotated[Services, Depends(get_services)]) -> TextToSpeech:
    if services.tts is None:
        raise HTTPException(status.HTTP_501_NOT_IMPLEMENTED, "后端没有配置语音合成服务")
    return services.tts


async def _read_limited(request: Request, limit: int) -> bytes:
    declared = request.headers.get("content-length")
    if declared is not None and declared.isdigit() and int(declared) > limit:
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "录音太长")
    chunks: list[bytes] = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > limit:
            raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "录音太长")
        chunks.append(chunk)
    return b"".join(chunks)


@router.post("/stt")
async def transcribe(
    request: Request,
    stt: Annotated[SpeechToText, Depends(_get_stt)],
    settings: Annotated[Settings, Depends(get_app_settings)],
    language: str | None = None,
) -> TranscriptionResult:
    """请求体直接是音频文件内容，`Content-Type` 是音频类型（推荐 16 kHz 单声道 WAV）。"""
    content_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if not content_type.startswith("audio/"):
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "请上传音频文件")
    audio = await _read_limited(request, settings.max_audio_bytes)
    if not audio:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "录音是空的")
    try:
        text = await stt.transcribe(audio, content_type=content_type, language=language)
    except SpeechServiceError as error:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(error)) from error
    return TranscriptionResult(text=text)


@router.post("/tts")
async def synthesize(
    body: SpeechRequest, tts: Annotated[TextToSpeech, Depends(_get_tts)]
) -> StreamingResponse:
    """边合成边返回：响应体是依次拼接的若干个完整 WAV 文件，每个文件自带文件头。"""
    try:
        chunks = await tts.stream(body.text)
    except SpeechServiceError as error:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(error)) from error
    # 关闭反向代理的缓冲，否则 nginx 会攒满缓冲区才转发，流式就白做了。
    return StreamingResponse(chunks, media_type="audio/wav", headers={"X-Accel-Buffering": "no"})
