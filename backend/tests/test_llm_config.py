import json
from typing import Any

import httpx2
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from pydantic_ai import models
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.models.test import TestModel
from pydantic_ai.profiles.openai import OpenAIModelProfile
from pydantic_ai.providers.deepseek import DeepSeekProvider
from pydantic_ai.providers.openai import OpenAIProvider

from asktolearn.agents.tutor import build_model, build_model_settings
from asktolearn.app import create_app
from asktolearn.config import OFFLINE_MODEL, Settings

BASE_URL = "https://gateway.example/openai/v1"


def _chat_model(settings: Settings) -> OpenAIChatModel:
    model = build_model(settings)
    assert isinstance(model, OpenAIChatModel)
    return model


def test_openai_dialect_is_the_default_for_a_custom_base_url() -> None:
    model = _chat_model(Settings(llm_model="qwen-plus", llm_base_url=BASE_URL, llm_api_key="k"))  # type: ignore[arg-type]
    assert isinstance(model._provider, OpenAIProvider)  # pyright: ignore[reportPrivateUsage]
    assert model._provider.base_url.rstrip("/") == BASE_URL  # pyright: ignore[reportPrivateUsage]


def test_deepseek_dialect_uses_the_gateway_and_reads_reasoning_content() -> None:
    settings = Settings(
        llm_provider="deepseek",
        llm_model="deepseek-v4.1-flash",
        llm_base_url=BASE_URL,
        llm_api_key="k",  # type: ignore[arg-type]
    )
    model = _chat_model(settings)

    assert isinstance(model._provider, DeepSeekProvider)  # pyright: ignore[reportPrivateUsage]
    assert model._provider.base_url.rstrip("/") == BASE_URL  # pyright: ignore[reportPrivateUsage]
    profile: OpenAIModelProfile = model.profile
    assert profile.get("openai_chat_thinking_field") == "reasoning_content"
    assert profile.get("supports_thinking") is True


def test_offline_model_wins_over_the_dialect() -> None:
    model = build_model(Settings(llm_provider="deepseek", llm_model=OFFLINE_MODEL))
    assert isinstance(model, TestModel)


@pytest.mark.parametrize(
    ("thinking", "expected"),
    [("off", False), ("low", "low"), ("high", "high"), ("max", "max")],
)
def test_thinking_maps_to_model_settings(thinking: str, expected: object) -> None:
    settings = Settings.model_validate(
        {"llm_provider": "deepseek", "llm_model": OFFLINE_MODEL, "llm_thinking": thinking}
    )
    model_settings = build_model_settings(settings)
    assert model_settings is not None
    assert model_settings.get("thinking") == expected


def test_thinking_is_left_to_the_model_when_unset() -> None:
    assert build_model_settings(Settings(llm_provider="deepseek", llm_model=OFFLINE_MODEL)) is None


def test_thinking_requires_the_deepseek_dialect() -> None:
    with pytest.raises(ValidationError, match="provider=deepseek"):
        Settings(llm_thinking="high")


def test_a_request_can_override_the_configured_effort() -> None:
    settings = Settings(llm_provider="deepseek", llm_model=OFFLINE_MODEL, llm_thinking="high")

    assert build_model_settings(settings, thinking="max") == {"thinking": "max"}
    assert build_model_settings(settings, thinking="off") == {"thinking": False}
    # 不传就沿用配置里的默认值。
    assert build_model_settings(settings) == {"thinking": "high"}

    unset = Settings(llm_provider="deepseek", llm_model=OFFLINE_MODEL)
    assert build_model_settings(unset, thinking="low") == {"thinking": "low"}
    assert build_model_settings(unset) is None


def _chat_body(text: str, **extra: object) -> dict[str, object]:
    return {
        "id": "chat-1",
        "trigger": "submit-message",
        "messages": [{"id": "m1", "role": "user", "parts": [{"type": "text", "text": text}]}],
        **extra,
    }


def _sse(*deltas: dict[str, object]) -> bytes:
    def chunk(delta: dict[str, object], finish: str | None = None) -> str:
        payload = {
            "id": "c",
            "object": "chat.completion.chunk",
            "created": 0,
            "model": "deepseek-v4.1-flash",
            "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
        }
        return f"data: {json.dumps(payload)}\n\n"

    return ("".join(chunk(d) for d in deltas) + chunk({}, "stop") + "data: [DONE]\n\n").encode()


def test_reasoning_is_streamed_and_the_effort_reaches_the_model(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    requests: list[dict[str, Any]] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        requests.append(json.loads(request.content))
        body = _sse(
            {"role": "assistant", "content": ""},
            {"reasoning_content": "先想想。"},
            {"content": "答案是 42。"},
        )
        return httpx2.Response(200, content=body, headers={"content-type": "text/event-stream"})

    provider = DeepSeekProvider(
        base_url=BASE_URL,
        api_key="k",
        http_client=httpx2.AsyncClient(transport=httpx2.MockTransport(handler)),
    )
    model = OpenAIChatModel("deepseek-v4.1-flash", provider=provider)

    def build_mock_model(_: Settings) -> OpenAIChatModel:
        return model

    monkeypatch.setattr("asktolearn.agents.tutor.build_model", build_mock_model)
    monkeypatch.setattr(models, "ALLOW_MODEL_REQUESTS", True)

    settings = Settings(
        llm_provider="deepseek",
        llm_model="deepseek-v4.1-flash",
        llm_thinking="high",
    )
    response = TestClient(create_app(settings)).post(
        "/chat",
        json={
            "id": "chat-1",
            "trigger": "submit-message",
            "messages": [
                {"id": "m1", "role": "user", "parts": [{"type": "text", "text": "6 乘 7 等于几？"}]}
            ],
        },
    )

    assert response.status_code == 200
    events = [
        json.loads(line.removeprefix("data: "))
        for line in response.text.splitlines()
        if line.startswith("data: ") and line != "data: [DONE]"
    ]
    assert [e for e in events if e["type"] == "error"] == []
    assert "reasoning-delta" in [e["type"] for e in events]
    answer = "".join(e["delta"] for e in events if e["type"] == "text-delta")
    assert answer == "答案是 42。"
    assert requests[0]["reasoning_effort"] == "high"


def _gateway_chat_bodies(
    monkeypatch: pytest.MonkeyPatch, settings: Settings, body: dict[str, object]
) -> list[dict[str, Any]]:
    """发一条消息给假网关，返回网关收到的请求体。"""
    bodies: list[dict[str, Any]] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        bodies.append(json.loads(request.content))
        sse = _sse({"role": "assistant", "content": "好"})
        return httpx2.Response(200, content=sse, headers={"content-type": "text/event-stream"})

    provider = DeepSeekProvider(
        base_url=BASE_URL,
        api_key="k",
        http_client=httpx2.AsyncClient(transport=httpx2.MockTransport(handler)),
    )
    model = OpenAIChatModel("deepseek-v4.1-flash", provider=provider)

    def build_mock_model(_: Settings) -> OpenAIChatModel:
        return model

    monkeypatch.setattr("asktolearn.agents.tutor.build_model", build_mock_model)
    monkeypatch.setattr(models, "ALLOW_MODEL_REQUESTS", True)

    response = TestClient(create_app(settings)).post("/chat", json=body)
    assert response.status_code == 200
    return bodies


@pytest.mark.parametrize(("chosen", "expected"), [("low", "low"), ("max", "max")])
def test_the_request_picks_the_effort(
    monkeypatch: pytest.MonkeyPatch, chosen: str, expected: str
) -> None:
    settings = Settings(
        llm_provider="deepseek", llm_model="deepseek-v4.1-flash", llm_thinking="high"
    )

    (sent,) = _gateway_chat_bodies(
        monkeypatch, settings, _chat_body("6 乘 7 等于几？", thinking=chosen)
    )

    assert sent["reasoning_effort"] == expected


def test_a_request_without_a_choice_keeps_the_configured_effort(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings = Settings(
        llm_provider="deepseek", llm_model="deepseek-v4.1-flash", llm_thinking="low"
    )

    (sent,) = _gateway_chat_bodies(monkeypatch, settings, _chat_body("你好"))

    assert sent["reasoning_effort"] == "low"


def test_an_unknown_effort_is_rejected() -> None:
    response = TestClient(create_app(Settings(llm_model=OFFLINE_MODEL))).post(
        "/chat", json=_chat_body("你好", thinking="extreme")
    )

    assert response.status_code == 422
    assert "思考强度" in response.json()["detail"]


def test_an_effort_cannot_be_chosen_on_a_model_without_the_deepseek_dialect() -> None:
    response = TestClient(create_app(Settings(llm_model=OFFLINE_MODEL))).post(
        "/chat", json=_chat_body("你好", thinking="high")
    )

    assert response.status_code == 400
    assert "不能调整思考强度" in response.json()["detail"]


def test_capabilities_say_whether_the_effort_can_be_chosen() -> None:
    direct = TestClient(create_app(Settings(llm_model=OFFLINE_MODEL)))
    assert direct.get("/capabilities").json()["thinking"] is False

    deepseek = TestClient(create_app(Settings(llm_provider="deepseek", llm_model=OFFLINE_MODEL)))
    assert deepseek.get("/capabilities").json()["thinking"] is True


def _gateway_chat_requests(
    monkeypatch: pytest.MonkeyPatch, settings: Settings, chat_ids: list[str]
) -> list[httpx2.Headers]:
    """向假网关各发一条消息（每个对话 id 一条），返回网关收到的请求头。"""
    headers: list[httpx2.Headers] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        headers.append(request.headers)
        body = _sse({"role": "assistant", "content": ""}, {"content": "好"})
        return httpx2.Response(200, content=body, headers={"content-type": "text/event-stream"})

    provider = DeepSeekProvider(
        base_url=BASE_URL,
        api_key="k",
        http_client=httpx2.AsyncClient(transport=httpx2.MockTransport(handler)),
    )
    model = OpenAIChatModel("deepseek-v4.1-flash", provider=provider)

    def build_mock_model(_: Settings) -> OpenAIChatModel:
        return model

    monkeypatch.setattr("asktolearn.agents.tutor.build_model", build_mock_model)
    monkeypatch.setattr(models, "ALLOW_MODEL_REQUESTS", True)

    client = TestClient(create_app(settings))
    for chat_id in chat_ids:
        response = client.post(
            "/chat",
            json={
                "id": chat_id,
                "trigger": "submit-message",
                "messages": [
                    {"id": "m", "role": "user", "parts": [{"type": "text", "text": "你好"}]}
                ],
            },
        )
        assert response.status_code == 200
    return headers


def test_gateway_headers_identify_the_client_and_the_conversation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings = Settings(
        llm_provider="deepseek",
        llm_model="deepseek-v4.1-flash",
        llm_thinking="high",
        llm_user_agent="AskToLearn/0.1",
        llm_session_header="x-opencode-session",
    )

    first, again, other = _gateway_chat_requests(
        monkeypatch, settings, ["chat-a", "chat-a", "chat-b"]
    )

    assert first["user-agent"] == "AskToLearn/0.1"
    assert first["x-opencode-session"] == again["x-opencode-session"]
    assert first["x-opencode-session"] != other["x-opencode-session"]
    assert "chat-a" not in first["x-opencode-session"]


def test_gateway_headers_are_not_sent_unless_configured(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = Settings(llm_provider="deepseek", llm_model="deepseek-v4.1-flash")

    (headers,) = _gateway_chat_requests(monkeypatch, settings, ["chat-a"])

    assert "x-opencode-session" not in headers
    assert headers["user-agent"] != "AskToLearn/0.1"


def test_gateway_headers_do_not_drop_the_thinking_effort() -> None:
    settings = Settings(
        llm_provider="deepseek",
        llm_model=OFFLINE_MODEL,
        llm_thinking="max",
        llm_user_agent="AskToLearn/0.1",
        llm_session_header="x-session",
    )

    model_settings = build_model_settings(settings, "s-1")

    assert model_settings == {
        "thinking": "max",
        "extra_headers": {"User-Agent": "AskToLearn/0.1", "x-session": "s-1"},
    }
    assert build_model_settings(settings) == {
        "thinking": "max",
        "extra_headers": {"User-Agent": "AskToLearn/0.1"},
    }
