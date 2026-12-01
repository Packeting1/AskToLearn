"""语音识别（STT）和语音合成（TTS）的接口，以及 OpenAI 兼容服务的实现。

业务代码只依赖 Protocol。厂商或自部署服务（如 mlx-audio 上的 Qwen3-ASR / Qwen3-TTS）
只要提供 OpenAI 兼容接口，就可以通过配置接入，换用其他服务时新增一个实现即可。
"""

from dataclasses import dataclass
from typing import Protocol, cast

import httpx
from pydantic import SecretStr

from asktolearn.config import Settings


class SpeechServiceError(Exception):
    """远程语音服务不可用或返回了错误。消息可以直接展示给用户，不含请求内容。

    `detail` 是服务端返回的原因（如参考音频不存在），只给配置页排查问题用。
    """

    def __init__(self, message: str, *, detail: str | None = None) -> None:
        super().__init__(message)
        self.detail = detail


@dataclass(frozen=True)
class SynthesizedAudio:
    data: bytes
    media_type: str


class SpeechToText(Protocol):
    async def transcribe(
        self, audio: bytes, *, content_type: str, language: str | None = None
    ) -> str: ...


class TextToSpeech(Protocol):
    async def synthesize(self, text: str) -> SynthesizedAudio: ...


_AUDIO_EXTENSIONS = {
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/wave": "wav",
    "audio/mpeg": "mp3",
    "audio/mp4": "m4a",
    "audio/webm": "webm",
    "audio/ogg": "ogg",
    "audio/flac": "flac",
}

_TTS_MEDIA_TYPES = {
    "wav": "audio/wav",
    "mp3": "audio/mpeg",
    "flac": "audio/flac",
    "opus": "audio/ogg",
    "aac": "audio/aac",
}


def _headers(api_key: SecretStr | None) -> dict[str, str]:
    if api_key is None:
        return {}
    return {"Authorization": f"Bearer {api_key.get_secret_value()}"}


def _upstream_detail(response: httpx.Response) -> str | None:
    text = response.text
    try:
        payload: object = response.json()
    except ValueError:
        payload = None
    if isinstance(payload, dict) and "detail" in payload:
        text = str(cast("dict[str, object]", payload)["detail"])
    return text.strip()[:300] or None


def _check(response: httpx.Response, service: str) -> None:
    if response.is_error:
        raise SpeechServiceError(
            f"{service}服务返回了错误（HTTP {response.status_code}）",
            detail=_upstream_detail(response),
        )


class OpenAICompatibleSTT:
    def __init__(
        self,
        client: httpx.AsyncClient,
        *,
        base_url: str,
        model: str,
        api_key: SecretStr | None = None,
        default_language: str | None = None,
    ) -> None:
        self._client = client
        self._url = f"{base_url.rstrip('/')}/audio/transcriptions"
        self._model = model
        self._api_key = api_key
        self._default_language = default_language

    async def transcribe(
        self, audio: bytes, *, content_type: str, language: str | None = None
    ) -> str:
        extension = _AUDIO_EXTENSIONS.get(content_type, "wav")
        data = {"model": self._model, "response_format": "json"}
        language = language or self._default_language
        if language:
            data["language"] = language
        try:
            response = await self._client.post(
                self._url,
                headers=_headers(self._api_key),
                data=data,
                files={"file": (f"audio.{extension}", audio, content_type)},
            )
            _check(response, "语音识别")
            payload: object = response.json()
        except httpx.HTTPError as error:
            raise SpeechServiceError("无法连接语音识别服务") from error
        except ValueError as error:
            raise SpeechServiceError("语音识别服务返回了无法解析的内容") from error
        text = cast("dict[str, object]", payload).get("text") if isinstance(payload, dict) else None
        if not isinstance(text, str):
            raise SpeechServiceError("语音识别服务返回了无法解析的内容")
        return text.strip()


class OpenAICompatibleTTS:
    def __init__(
        self,
        client: httpx.AsyncClient,
        *,
        base_url: str,
        model: str,
        api_key: SecretStr | None = None,
        voice: str | None = None,
        lang_code: str | None = None,
        speed: float | None = None,
        instruct: str | None = None,
        ref_audio: str | None = None,
        ref_text: str | None = None,
        response_format: str = "wav",
    ) -> None:
        self._client = client
        self._url = f"{base_url.rstrip('/')}/audio/speech"
        self._api_key = api_key
        self._response_format = response_format
        self._body: dict[str, object] = {"model": model, "response_format": response_format}
        optional = {
            "voice": voice,
            "lang_code": lang_code,
            "speed": speed,
            "instruct": instruct,
            "ref_audio": ref_audio,
            "ref_text": ref_text,
        }
        self._body.update({key: value for key, value in optional.items() if value is not None})

    async def synthesize(self, text: str) -> SynthesizedAudio:
        try:
            response = await self._client.post(
                self._url,
                headers=_headers(self._api_key),
                json={**self._body, "input": text},
            )
            _check(response, "语音合成")
        except httpx.HTTPError as error:
            raise SpeechServiceError("无法连接语音合成服务") from error
        if not response.content:
            raise SpeechServiceError("语音合成服务没有返回音频")
        header = response.headers.get("content-type", "").split(";")[0].strip()
        media_type = header if header.startswith("audio/") else None
        return SynthesizedAudio(
            data=response.content,
            media_type=media_type or _TTS_MEDIA_TYPES.get(self._response_format, "audio/wav"),
        )


def build_stt(settings: Settings, client: httpx.AsyncClient) -> SpeechToText | None:
    if settings.stt_base_url is None or settings.stt_model is None:
        return None
    return OpenAICompatibleSTT(
        client,
        base_url=settings.stt_base_url,
        model=settings.stt_model,
        api_key=settings.stt_api_key,
        default_language=settings.stt_language,
    )


def build_tts(settings: Settings, client: httpx.AsyncClient) -> TextToSpeech | None:
    if settings.tts_base_url is None or settings.tts_model is None:
        return None
    return OpenAICompatibleTTS(
        client,
        base_url=settings.tts_base_url,
        model=settings.tts_model,
        api_key=settings.tts_api_key,
        voice=settings.tts_voice,
        lang_code=settings.tts_lang_code,
        speed=settings.tts_speed,
        instruct=settings.tts_instruct,
        ref_audio=settings.tts_ref_audio,
        ref_text=settings.tts_ref_text,
        response_format=settings.tts_response_format,
    )
