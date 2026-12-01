"""语音识别（STT）和语音合成（TTS）的接口，以及 OpenAI 兼容服务的实现。

业务代码只依赖 Protocol。厂商或自部署服务（如 mlx-audio 上的 Qwen3-ASR / Qwen3-TTS）
只要提供 OpenAI 兼容接口，就可以通过配置接入，换用其他服务时新增一个实现即可。
"""

import logging
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Protocol, cast

import httpx
from pydantic import SecretStr

from asktolearn.config import Settings

logger = logging.getLogger(__name__)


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
    async def synthesize(self, text: str) -> SynthesizedAudio:
        """一次返回完整的音频文件，配置页试听用。"""
        ...

    async def stream(self, text: str) -> AsyncIterator[bytes]:
        """边合成边返回音频。连不上或服务端报错时在返回迭代器之前抛 SpeechServiceError。

        字节流是若干个依次拼接的完整 WAV 文件（mlx-audio 流式输出每一块都自带文件头）。
        """
        ...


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
    ) -> None:
        self._client = client
        self._url = f"{base_url.rstrip('/')}/audio/speech"
        self._api_key = api_key
        # 固定 WAV：无需解码，前端也能直接按文件头切分流式返回的各个音频块。
        self._body: dict[str, object] = {"model": model, "response_format": "wav"}
        optional = {
            "voice": voice,
            "lang_code": lang_code,
            "speed": speed,
            "instruct": instruct,
            "ref_audio": ref_audio,
            "ref_text": ref_text,
        }
        self._body.update({key: value for key, value in optional.items() if value is not None})

    def _request(self, text: str, *, stream: bool) -> httpx.Request:
        body = {**self._body, "input": text}
        if stream:
            body["stream"] = True
        return self._client.build_request(
            "POST", self._url, headers=_headers(self._api_key), json=body
        )

    async def synthesize(self, text: str) -> SynthesizedAudio:
        try:
            response = await self._client.send(self._request(text, stream=False))
            _check(response, "语音合成")
        except httpx.HTTPError as error:
            raise SpeechServiceError("无法连接语音合成服务") from error
        if not response.content:
            raise SpeechServiceError("语音合成服务没有返回音频")
        header = response.headers.get("content-type", "").split(";")[0].strip()
        return SynthesizedAudio(
            data=response.content, media_type=header if header.startswith("audio/") else "audio/wav"
        )

    async def stream(self, text: str) -> AsyncIterator[bytes]:
        try:
            response = await self._client.send(self._request(text, stream=True), stream=True)
            if response.is_error:
                try:
                    await response.aread()
                finally:
                    await response.aclose()
        except httpx.HTTPError as error:
            raise SpeechServiceError("无法连接语音合成服务") from error
        _check(response, "语音合成")
        return _relay(response)


async def _relay(response: httpx.Response) -> AsyncIterator[bytes]:
    """把上游音频原样转发；响应头已经发出后，上游中断只能提前结束。"""
    try:
        async for chunk in response.aiter_bytes():
            yield chunk
    except httpx.HTTPError:
        logger.warning("语音合成服务在返回音频的途中中断了连接")
    finally:
        await response.aclose()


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
    )
