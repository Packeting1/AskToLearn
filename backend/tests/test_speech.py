import json
from collections.abc import AsyncIterator

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from asktolearn.app import create_app
from asktolearn.config import OFFLINE_MODEL, Settings
from asktolearn.services.speech import (
    OpenAICompatibleSTT,
    OpenAICompatibleTTS,
    SpeechServiceError,
    SynthesizedAudio,
)


class FakeSTT:
    def __init__(self, text: str = "你好") -> None:
        self.text = text
        self.calls: list[tuple[bytes, str, str | None]] = []

    async def transcribe(
        self, audio: bytes, *, content_type: str, language: str | None = None
    ) -> str:
        self.calls.append((audio, content_type, language))
        return self.text


class BrokenSTT:
    async def transcribe(
        self, audio: bytes, *, content_type: str, language: str | None = None
    ) -> str:
        raise SpeechServiceError("无法连接语音识别服务")


class FakeTTS:
    def __init__(self) -> None:
        self.texts: list[str] = []

    async def synthesize(self, text: str) -> SynthesizedAudio:
        self.texts.append(text)
        return SynthesizedAudio(data=b"RIFFfake", media_type="audio/wav")

    async def stream(self, text: str) -> AsyncIterator[bytes]:
        self.texts.append(text)

        async def chunks() -> AsyncIterator[bytes]:
            yield b"RIFFone"
            yield b"RIFFtwo"

        return chunks()


class BrokenTTS:
    async def synthesize(self, text: str) -> SynthesizedAudio:
        raise SpeechServiceError("无法连接语音合成服务")

    async def stream(self, text: str) -> AsyncIterator[bytes]:
        raise SpeechServiceError("无法连接语音合成服务")


def _settings(**overrides: object) -> Settings:
    return Settings(llm_model=OFFLINE_MODEL, **overrides)  # type: ignore[arg-type]


def test_capabilities_reflect_configuration() -> None:
    plain = TestClient(create_app(_settings()))
    assert plain.get("/capabilities").json() == {
        "vision": True,
        "stt": False,
        "tts": False,
        "thinking": False,
        "learning": False,
        "quiz": True,
        "visual": True,
        "board_view": True,
        "ask_student": True,
        "board_glance": True,
        "bank": False,
        "embedding": False,
        "suggest": True,
        "assist": True,
    }

    full = TestClient(create_app(_settings(llm_vision=False), stt=FakeSTT(), tts=FakeTTS()))
    assert full.get("/capabilities").json() == {
        "vision": False,
        "stt": True,
        "tts": True,
        "thinking": False,
        "learning": False,
        "quiz": True,
        "visual": True,
        "board_view": False,
        "ask_student": True,
        "board_glance": False,
        "bank": False,
        "embedding": False,
        "suggest": True,
        "assist": True,
    }


def test_capabilities_and_speech_require_token() -> None:
    client = TestClient(create_app(_settings(access_token="secret"), stt=FakeSTT(), tts=FakeTTS()))
    assert client.get("/capabilities").status_code == 401
    assert (
        client.post("/stt", content=b"x", headers={"content-type": "audio/wav"}).status_code == 401
    )
    assert client.post("/tts", json={"text": "hi"}).status_code == 401

    auth = {"Authorization": "Bearer secret"}
    assert client.get("/capabilities", headers=auth).status_code == 200


def test_stt_returns_transcript() -> None:
    stt = FakeSTT("极限的定义是什么")
    client = TestClient(create_app(_settings(), stt=stt))

    response = client.post(
        "/stt?language=Chinese", content=b"RIFFaudio", headers={"content-type": "audio/wav"}
    )

    assert response.status_code == 200
    assert response.json() == {"text": "极限的定义是什么"}
    assert stt.calls == [(b"RIFFaudio", "audio/wav", "Chinese")]


def test_stt_rejects_bad_input() -> None:
    client = TestClient(create_app(_settings(max_audio_bytes=10), stt=FakeSTT()))

    not_audio = client.post("/stt", content=b"x", headers={"content-type": "text/plain"})
    assert not_audio.status_code == 415
    empty = client.post("/stt", content=b"", headers={"content-type": "audio/wav"})
    assert empty.status_code == 400
    too_big = client.post("/stt", content=b"x" * 11, headers={"content-type": "audio/wav"})
    assert too_big.status_code == 413


def test_stt_not_configured_and_upstream_failure() -> None:
    off = TestClient(create_app(_settings()))
    assert off.post("/stt", content=b"x", headers={"content-type": "audio/wav"}).status_code == 501

    broken = TestClient(create_app(_settings(), stt=BrokenSTT()))
    response = broken.post("/stt", content=b"x", headers={"content-type": "audio/wav"})
    assert response.status_code == 502
    assert "语音识别" in response.json()["detail"]


def test_tts_streams_the_audio_through() -> None:
    tts = FakeTTS()
    client = TestClient(create_app(_settings(), tts=tts))

    response = client.post("/tts", json={"text": "你好。"})

    assert response.status_code == 200
    assert response.headers["content-type"] == "audio/wav"
    assert response.headers["x-accel-buffering"] == "no"
    assert response.content == b"RIFFoneRIFFtwo"
    assert tts.texts == ["你好。"]


def test_tts_validates_text_and_service() -> None:
    client = TestClient(create_app(_settings(), tts=FakeTTS()))
    assert client.post("/tts", json={"text": ""}).status_code == 422
    assert client.post("/tts", json={"text": "字" * 1001}).status_code == 422

    assert TestClient(create_app(_settings())).post("/tts", json={"text": "hi"}).status_code == 501
    broken = TestClient(create_app(_settings(), tts=BrokenTTS()))
    assert broken.post("/tts", json={"text": "hi"}).status_code == 502


def test_speech_settings_must_be_complete() -> None:
    with pytest.raises(ValueError, match="STT 的 base_url"):
        Settings(stt_base_url="http://mac:8000/v1")
    with pytest.raises(ValueError, match="TTS 的 base_url"):
        Settings(tts_model="m")
    Settings(stt_base_url="http://mac:8000/v1", stt_model="m")


def test_reference_text_needs_a_reference_audio() -> None:
    with pytest.raises(ValueError, match="ref_audio"):
        Settings(tts_ref_text="你好呀")
    Settings(tts_ref_audio="/Users/me/voice.wav")
    Settings(tts_ref_audio="/Users/me/voice.wav", tts_ref_text="你好呀")


async def test_openai_compatible_stt_request_shape() -> None:
    seen: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["auth"] = request.headers.get("authorization")
        seen["body"] = request.content
        return httpx.Response(200, json={"text": "  你好 "})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        stt = OpenAICompatibleSTT(
            client,
            base_url="http://mac:8000/v1/",
            model="mlx-community/Qwen3-ASR-0.6B-8bit",
            api_key=SecretStr("k"),
            default_language="Chinese",
        )
        text = await stt.transcribe(b"RIFFaudio", content_type="audio/wav")

    assert text == "你好"
    assert seen["url"] == "http://mac:8000/v1/audio/transcriptions"
    assert seen["auth"] == "Bearer k"
    body = seen["body"]
    assert isinstance(body, bytes)
    assert b"mlx-community/Qwen3-ASR-0.6B-8bit" in body
    assert b'filename="audio.wav"' in body
    assert b"Chinese" in body
    assert b"RIFFaudio" in body


async def test_openai_compatible_stt_errors() -> None:
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda _: httpx.Response(500, text="boom"))
    ) as client:
        stt = OpenAICompatibleSTT(client, base_url="http://mac/v1", model="m")
        with pytest.raises(SpeechServiceError, match="HTTP 500"):
            await stt.transcribe(b"x", content_type="audio/wav")

    def refuse(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(refuse)) as client:
        stt = OpenAICompatibleSTT(client, base_url="http://mac/v1", model="m")
        with pytest.raises(SpeechServiceError, match="无法连接"):
            await stt.transcribe(b"x", content_type="audio/wav")

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda _: httpx.Response(200, json={"nope": 1}))
    ) as client:
        stt = OpenAICompatibleSTT(client, base_url="http://mac/v1", model="m")
        with pytest.raises(SpeechServiceError, match="无法解析"):
            await stt.transcribe(b"x", content_type="audio/wav")


async def test_openai_compatible_tts_sends_only_configured_fields() -> None:
    bodies: list[dict[str, object]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return httpx.Response(200, content=b"RIFFwav", headers={"content-type": "audio/wav"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        minimal = OpenAICompatibleTTS(client, base_url="http://mac/v1", model="m")
        audio = await minimal.synthesize("你好")
        configured = OpenAICompatibleTTS(
            client,
            base_url="http://mac/v1",
            model="m",
            voice="Vivian",
            lang_code="chinese",
            speed=1.1,
            instruct="温柔",
            ref_audio="/Users/me/.mlx-audio/voices/me.wav",
            ref_text="你好呀",
        )
        await configured.synthesize("再见")

    assert audio == SynthesizedAudio(data=b"RIFFwav", media_type="audio/wav")
    assert bodies[0] == {"model": "m", "response_format": "wav", "input": "你好"}
    assert bodies[1] == {
        "model": "m",
        "response_format": "wav",
        "voice": "Vivian",
        "lang_code": "chinese",
        "speed": 1.1,
        "instruct": "温柔",
        "ref_audio": "/Users/me/.mlx-audio/voices/me.wav",
        "ref_text": "你好呀",
        "input": "再见",
    }


async def test_openai_compatible_tts_stream_relays_the_upstream_bytes() -> None:
    bodies: list[dict[str, object]] = []
    closed: list[bool] = []

    class Chunks(httpx.AsyncByteStream):
        async def __aiter__(self) -> AsyncIterator[bytes]:
            yield b"RIFF1"
            yield b"RIFF2"

        async def aclose(self) -> None:
            closed.append(True)

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return httpx.Response(200, stream=Chunks(), headers={"content-type": "audio/wav"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        tts = OpenAICompatibleTTS(client, base_url="http://mac/v1", model="m", voice="Vivian")
        chunks = [chunk async for chunk in await tts.stream("你好")]

    assert chunks == [b"RIFF1", b"RIFF2"]
    assert closed == [True]
    assert bodies == [
        {
            "model": "m",
            "response_format": "wav",
            "voice": "Vivian",
            "input": "你好",
            "stream": True,
        }
    ]


async def test_openai_compatible_tts_stream_ends_early_when_upstream_drops() -> None:
    class Dropping(httpx.AsyncByteStream):
        async def __aiter__(self) -> AsyncIterator[bytes]:
            yield b"RIFF1"
            raise httpx.ReadError("connection reset")

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda _: httpx.Response(200, stream=Dropping()))
    ) as client:
        tts = OpenAICompatibleTTS(client, base_url="http://mac/v1", model="m")
        assert [chunk async for chunk in await tts.stream("x")] == [b"RIFF1"]


async def test_openai_compatible_tts_stream_errors_come_before_the_stream() -> None:
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(
            lambda _: httpx.Response(400, json={"detail": "Reference audio file not found"})
        )
    ) as client:
        tts = OpenAICompatibleTTS(client, base_url="http://mac/v1", model="m")
        with pytest.raises(SpeechServiceError, match="HTTP 400") as caught:
            await tts.stream("x")
    assert caught.value.detail == "Reference audio file not found"

    def refuse(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(refuse)) as client:
        tts = OpenAICompatibleTTS(client, base_url="http://mac/v1", model="m")
        with pytest.raises(SpeechServiceError, match="无法连接"):
            await tts.stream("x")


async def test_openai_compatible_tts_errors() -> None:
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda _: httpx.Response(200, content=b""))
    ) as client:
        tts = OpenAICompatibleTTS(client, base_url="http://mac/v1", model="m")
        with pytest.raises(SpeechServiceError, match="没有返回音频"):
            await tts.synthesize("x")

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda _: httpx.Response(404))
    ) as client:
        tts = OpenAICompatibleTTS(client, base_url="http://mac/v1", model="m")
        with pytest.raises(SpeechServiceError, match="HTTP 404"):
            await tts.synthesize("x")
