"""POST /board/glance：旁观画板，有明显错误才说一句。"""

import base64
import dataclasses
import logging
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic_ai import Agent, BinaryContent
from pydantic_ai.messages import ModelMessage, ModelRequest, ModelResponse, TextPart, UserPromptPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from asktolearn.api.board import GLANCE_MIN_INTERVAL, MinInterval
from asktolearn.app import create_app
from asktolearn.config import OFFLINE_MODEL, Settings

PNG = b"\x89PNG\r\n\x1a\nfake-image-bytes"


def _uri(media_type: str = "image/png") -> str:
    return f"data:{media_type};base64,{base64.b64encode(PNG).decode()}"


def _client(reply: str | Exception = "OK", *, clock: Any = None, **settings: Any) -> TestClient:
    seen: list[ModelMessage] = []

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        seen[:] = messages
        if isinstance(reply, Exception):
            raise reply
        return ModelResponse(parts=[TextPart(reply)])

    app = create_app(Settings(llm_model=OFFLINE_MODEL, **settings))
    services = app.state.services
    app.state.services = dataclasses.replace(
        services, tutor_agent=Agent(FunctionModel(respond), deps_type=type(None))
    )
    if clock is not None:
        app.state.glance_limiter = MinInterval(GLANCE_MIN_INTERVAL, clock)
    client = TestClient(app, "http://localhost")
    client.seen = seen  # type: ignore[attr-defined]
    return client


def _glance(client: TestClient, **body: Any) -> Any:
    return client.post("/board/glance", json={"image": _uri(), **body})


def test_a_found_mistake_is_returned_as_is() -> None:
    client = _client("第二行符号写反了")

    response = _glance(client, question="求导")

    assert response.status_code == 200
    assert response.json() == {"note": "第二行符号写反了"}


def test_the_model_sees_the_image_and_the_question() -> None:
    client = _client()

    _glance(client, question="求导")

    request = client.seen[0]  # type: ignore[attr-defined]
    assert isinstance(request, ModelRequest)
    (prompt,) = [p for p in request.parts if isinstance(p, UserPromptPart)]
    assert isinstance(prompt.content, list)
    assert "求导" in str(prompt.content[0])
    image = prompt.content[1]
    assert isinstance(image, BinaryContent)
    assert (image.data, image.media_type) == (PNG, "image/png")


def test_the_model_sees_the_recent_conversation() -> None:
    client = _client()

    _glance(client, context="学生：arctan 1 + arctan √3 等于多少？\nAI：7π/12")

    request = client.seen[0]  # type: ignore[attr-defined]
    assert isinstance(request, ModelRequest)
    (prompt,) = [p for p in request.parts if isinstance(p, UserPromptPart)]
    assert isinstance(prompt.content, list)
    assert "arctan 1 + arctan" in str(prompt.content[0])
    assert isinstance(prompt.content[1], BinaryContent)


def test_a_long_context_is_rejected() -> None:
    assert _glance(_client(), context="题" * 4001).status_code == 422


@pytest.mark.parametrize("reply", ["OK", "ok。", "OK，没问题", "  "])
def test_ok_means_nothing_to_say(reply: str) -> None:
    assert _glance(_client(reply)).json() == {"note": None}


def test_a_model_failure_is_not_an_error(caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.WARNING):
        response = _glance(_client(RuntimeError("boom")))

    assert response.status_code == 200
    assert response.json() == {"note": None}
    assert "画板旁观失败" in caplog.text


def test_a_slow_model_gives_up(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("asktolearn.api.board.GLANCE_TIMEOUT", 0.05)

    async def slow(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        import asyncio

        await asyncio.sleep(1)
        return ModelResponse(parts=[TextPart("晚了")])

    client = _client()
    client.app.state.services = dataclasses.replace(  # type: ignore[attr-defined]
        client.app.state.services,  # type: ignore[attr-defined]
        tutor_agent=Agent(FunctionModel(slow), deps_type=type(None)),
    )

    assert _glance(client).json() == {"note": None}


def test_it_is_not_available_without_vision() -> None:
    assert _glance(_client(llm_vision=False)).status_code == 501


@pytest.mark.parametrize(
    "image",
    [
        "https://example.com/a.png",
        "data:image/gif;base64,QUJD",
        "data:image/png",
    ],
)
def test_bad_images_are_rejected(image: str) -> None:
    assert _client().post("/board/glance", json={"image": image}).status_code == 400


def test_a_long_question_is_rejected() -> None:
    assert _glance(_client(), question="题" * 501).status_code == 422


def test_calls_closer_than_the_minimum_interval_get_429() -> None:
    now = [100.0]
    client = _client(clock=lambda: now[0])

    assert _glance(client).status_code == 200
    now[0] += GLANCE_MIN_INTERVAL - 0.1
    assert _glance(client).status_code == 429
    now[0] += 0.2
    assert _glance(client).status_code == 200


def test_rejected_requests_do_not_use_up_the_interval() -> None:
    client = _client(clock=lambda: 100.0)

    assert client.post("/board/glance", json={"image": "https://x/a.png"}).status_code == 400
    assert _glance(client).status_code == 200
