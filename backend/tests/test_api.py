import json

import pytest
from fastapi.testclient import TestClient

from asktolearn.app import create_app
from asktolearn.config import OFFLINE_MODEL, Settings


def _chat_body(text: str) -> dict[str, object]:
    return {
        "id": "chat-1",
        "trigger": "submit-message",
        "messages": [
            {"id": "m1", "role": "user", "parts": [{"type": "text", "text": text}]},
        ],
    }


def _sse_events(body: str) -> list[dict[str, object]]:
    events: list[dict[str, object]] = []
    for line in body.splitlines():
        if line.startswith("data: ") and line != "data: [DONE]":
            events.append(json.loads(line.removeprefix("data: ")))
    return events


def test_health() -> None:
    client = TestClient(create_app(Settings(llm_model=OFFLINE_MODEL)))
    assert client.get("/health").json() == {"status": "ok"}


def test_chat_streams_text_deltas() -> None:
    client = TestClient(create_app(Settings(llm_model=OFFLINE_MODEL)))
    response = client.post("/chat", json=_chat_body("什么是极限？"))

    assert response.status_code == 200
    types = [e["type"] for e in _sse_events(response.text)]
    assert "text-delta" in types
    assert types[-1] == "finish"
    text = "".join(str(e["delta"]) for e in _sse_events(response.text) if e["type"] == "text-delta")
    assert "离线测试模型" in text


def test_chat_response_disables_proxy_buffering() -> None:
    client = TestClient(create_app(Settings(llm_model=OFFLINE_MODEL)))
    response = client.post("/chat", json=_chat_body("hi"))

    assert response.headers["x-accel-buffering"] == "no"
    assert response.headers["cache-control"] == "no-cache"


def test_chat_requires_token_when_configured() -> None:
    settings = Settings(llm_model=OFFLINE_MODEL, access_token="secret")  # type: ignore[arg-type]
    client = TestClient(create_app(settings))

    assert client.post("/chat", json=_chat_body("hi")).status_code == 401
    wrong = client.post("/chat", json=_chat_body("hi"), headers={"Authorization": "Bearer nope"})
    assert wrong.status_code == 401
    ok = client.post("/chat", json=_chat_body("hi"), headers={"Authorization": "Bearer secret"})
    assert ok.status_code == 200


def test_health_stays_open_with_token() -> None:
    settings = Settings(llm_model=OFFLINE_MODEL, access_token="secret")  # type: ignore[arg-type]
    assert TestClient(create_app(settings)).get("/health").status_code == 200


def test_non_loopback_host_requires_token() -> None:
    with pytest.raises(ValueError, match="ACCESS_TOKEN"):
        Settings(host="0.0.0.0")
    Settings(host="0.0.0.0", access_token="secret")  # type: ignore[arg-type]
    Settings(host="127.0.0.1")
    Settings(host="localhost")


def test_cors_allows_tauri_origin() -> None:
    client = TestClient(create_app(Settings(llm_model=OFFLINE_MODEL)))
    response = client.options(
        "/chat",
        headers={
            "Origin": "http://tauri.localhost",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type",
        },
    )
    assert response.headers["access-control-allow-origin"] == "http://tauri.localhost"
