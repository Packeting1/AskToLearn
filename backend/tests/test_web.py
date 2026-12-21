import json
from collections.abc import AsyncIterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from pydantic_ai import Tool
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart, ToolReturnPart
from pydantic_ai.models.function import AgentInfo, DeltaToolCall, DeltaToolCalls, FunctionModel
from pydantic_ai.profiles import ModelProfile

from asktolearn.agents.tutor import build_tutor_agent
from asktolearn.agents.web import (
    WEB_INSTRUCTIONS,
    _links,  # pyright: ignore[reportPrivateUsage]
    _with_sources,  # pyright: ignore[reportPrivateUsage]
    build_capabilities,
    search_tool,
)
from asktolearn.app import create_app
from asktolearn.config import OFFLINE_MODEL, Settings
from asktolearn.services.admin_auth import AdminAuth

RESULTS = [
    {"title": "研招网", "href": "https://yz.chsi.com.cn/", "body": "报名入口"},
    {"title": "大纲", "href": "https://example.com/outline", "body": "数学一"},
]


class FakeDDGS:
    queries: list[str] = []

    def text(self, query: str, max_results: int | None = None) -> list[dict[str, str]]:
        self.queries.append(f"{query}|{max_results}")
        return RESULTS


@pytest.fixture(autouse=True)
def _fake_duckduckgo(monkeypatch: pytest.MonkeyPatch) -> None:
    FakeDDGS.queries = []
    monkeypatch.setattr("pydantic_ai.common_tools.duckduckgo.DDGS", FakeDDGS)


def _searching_model(returns: list[ToolReturnPart]) -> FunctionModel:
    """第一轮调用搜索工具，看到结果后回答；`returns` 收集模型看到的工具结果。"""

    async def respond(
        messages: list[ModelMessage], info: AgentInfo
    ) -> AsyncIterator[str | DeltaToolCalls]:
        returns.extend(
            part
            for message in messages
            for part in message.parts
            if isinstance(part, ToolReturnPart)
        )
        if returns:
            yield "查到了"
        else:
            call = DeltaToolCall(
                name=next(t.name for t in info.function_tools if t.name.endswith("_search")),
                json_args='{"query": "考研报名"}',
            )
            yield {0: call}

    # FunctionModel 默认声称支持所有原生工具，那样本地搜索会被丢掉；DeepSeek 这类模型并不支持。
    return FunctionModel(
        stream_function=respond, profile=ModelProfile(supported_native_tools=frozenset())
    )


def _searching_client(monkeypatch: pytest.MonkeyPatch, model: FunctionModel) -> TestClient:
    def build_mock_model(_: Settings) -> FunctionModel:
        return model

    monkeypatch.setattr("asktolearn.agents.tutor.build_model", build_mock_model)
    return TestClient(
        create_app(Settings(llm_model="mock", web_search="duckduckgo")), "http://localhost"
    )


def _events(body: str) -> list[dict[str, Any]]:
    return [
        json.loads(line.removeprefix("data: "))
        for line in body.splitlines()
        if line.startswith("data: ") and line != "data: [DONE]"
    ]


def test_nothing_is_added_while_web_tools_are_off() -> None:
    settings = Settings(llm_model=OFFLINE_MODEL)

    assert settings.web_search == "off"
    assert settings.web_fetch is False
    assert search_tool(settings) is None
    assert build_capabilities(settings) == []


def test_each_enabled_tool_becomes_a_capability() -> None:
    both = Settings(llm_model=OFFLINE_MODEL, web_search="duckduckgo", web_fetch=True)
    fetch_only = Settings(llm_model=OFFLINE_MODEL, web_fetch=True)

    assert [type(c).__name__ for c in build_capabilities(both)] == ["WebSearch", "WebFetch"]
    assert [type(c).__name__ for c in build_capabilities(fetch_only)] == ["WebFetch"]


def test_tavily_needs_an_api_key() -> None:
    with pytest.raises(ValidationError, match="Tavily"):
        Settings(llm_model=OFFLINE_MODEL, web_search="tavily")

    settings = Settings(llm_model=OFFLINE_MODEL, web_search="tavily", web_search_api_key="k")  # type: ignore[arg-type]
    assert [type(c).__name__ for c in build_capabilities(settings)] == ["WebSearch"]


@pytest.mark.parametrize(
    ("result", "links"),
    [
        ([{"title": "研招网", "href": "https://a.test/"}], [("https://a.test/", "研招网")]),
        ([{"title": "大纲", "url": "https://b.test/"}], [("https://b.test/", "大纲")]),
        ({"url": "https://c.test/", "content": "正文"}, [("https://c.test/", None)]),
        ([{"title": "没有网址", "body": "x"}, "不是字典"], []),
        (b"\x89PNG", []),
    ],
    ids=["duckduckgo", "tavily", "web_fetch", "no-url", "binary"],
)
def test_links_are_found_in_each_tools_result_shape(
    result: object, links: list[tuple[str, str | None]]
) -> None:
    assert _links(result) == links


async def test_a_tool_result_without_links_still_reaches_the_model() -> None:
    async def fetch(url: str) -> bytes:
        return b"\x89PNG"

    wrapped = _with_sources(Tool(fetch, name="web_fetch"))
    returned = await wrapped.function("https://a.test/pic.png")  # type: ignore[call-arg]

    assert returned.return_value == b"\x89PNG"
    assert returned.metadata == []


def test_the_instructions_mention_the_web_only_when_a_tool_is_on(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen: list[str | None] = []

    def reply(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        seen.append(info.instructions)
        return ModelResponse(parts=[TextPart("好")])

    def build_mock_model(_: Settings) -> FunctionModel:
        return FunctionModel(reply)

    monkeypatch.setattr("asktolearn.agents.tutor.build_model", build_mock_model)
    for settings in (Settings(llm_model="mock"), Settings(llm_model="mock", web_fetch=True)):
        build_tutor_agent(settings).run_sync("你好")

    off, on = seen
    assert off is not None
    assert on is not None
    assert WEB_INSTRUCTIONS.strip() not in off
    assert WEB_INSTRUCTIONS.strip() in on


def test_search_results_reach_the_model_unchanged_and_the_browser_as_sources(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    returns: list[ToolReturnPart] = []
    client = _searching_client(monkeypatch, _searching_model(returns))

    response = client.post(
        "/chat",
        json={
            "id": "chat-1",
            "trigger": "submit-message",
            "messages": [
                {"id": "m1", "role": "user", "parts": [{"type": "text", "text": "考研怎么报名"}]}
            ],
        },
    )

    assert response.status_code == 200
    events = _events(response.text)
    sources = [e for e in events if e["type"] == "source-url"]
    assert [(e["url"], e["title"]) for e in sources] == [
        ("https://yz.chsi.com.cn/", "研招网"),
        ("https://example.com/outline", "大纲"),
    ]
    assert "查到了" in "".join(e["delta"] for e in events if e["type"] == "text-delta")
    # 模型看到的是搜索结果本身，不是带来源的包装。
    assert returns[0].content == RESULTS
    assert FakeDDGS.queries == ["考研报名|5"]


def test_a_later_turn_can_carry_the_earlier_search_back(monkeypatch: pytest.MonkeyPatch) -> None:
    returns: list[ToolReturnPart] = []
    client = _searching_client(monkeypatch, _searching_model(returns))
    link = "https://yz.chsi.com.cn/"
    earlier_answer = {
        "id": "m2",
        "role": "assistant",
        "parts": [
            {"type": "step-start"},
            {
                "type": "tool-duckduckgo_search",
                "toolCallId": "call-1",
                "state": "output-available",
                "input": {"query": "考研报名"},
                "output": RESULTS,
            },
            {"type": "source-url", "sourceId": link, "url": link, "title": "研招网"},
            {"type": "step-start"},
            {"type": "text", "text": "查到了", "state": "done"},
        ],
    }

    response = client.post(
        "/chat",
        json={
            "id": "chat-1",
            "trigger": "submit-message",
            "messages": [
                {"id": "m1", "role": "user", "parts": [{"type": "text", "text": "怎么报名"}]},
                earlier_answer,
                {"id": "m3", "role": "user", "parts": [{"type": "text", "text": "截止时间呢"}]},
            ],
        },
    )

    assert response.status_code == 200
    assert returns[0].content == RESULTS
    assert "error" not in [e["type"] for e in _events(response.text)]


def _admin_client() -> TestClient:
    client = TestClient(
        create_app(
            Settings(llm_model=OFFLINE_MODEL),
            admin_auth=AdminAuth("admin", "admin-secret"),
        ),
        "http://localhost",
    )
    login = client.post(
        "/admin/api/login", json={"username": "admin", "password": "admin-secret"}
    )
    client.headers.update({"Authorization": f"Bearer {login.json()['token']}"})
    return client


def test_the_web_probe_reports_what_the_search_found() -> None:
    client = _admin_client()

    result = client.post(
        "/admin/api/test/web", json={"values": {"web_search": "duckduckgo"}}
    ).json()

    assert result["ok"] is True
    assert "2 条结果" in result["message"]
    assert "研招网" in result["message"]
    assert client.get("/admin/api/config").json()["values"]["web_search"] == "off"


def test_the_web_probe_explains_when_search_is_off_or_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client = _admin_client()
    off = client.post("/admin/api/test/web", json={}).json()
    assert off["ok"] is False
    assert "关闭" in off["message"]

    def blocked(self: FakeDDGS, query: str, max_results: int | None = None) -> list[dict[str, str]]:
        raise ConnectionError("连不上 duckduckgo")

    monkeypatch.setattr(FakeDDGS, "text", blocked)
    failed = client.post(
        "/admin/api/test/web", json={"values": {"web_search": "duckduckgo"}}
    ).json()
    assert failed["ok"] is False
    assert "连不上 duckduckgo" in failed["detail"]


def test_web_settings_are_saved_and_tavily_without_a_key_is_rejected() -> None:
    client = _admin_client()

    rejected = client.put("/admin/api/config", json={"values": {"web_search": "tavily"}})
    assert rejected.status_code == 422
    assert "Tavily" in rejected.json()["detail"]

    saved = client.put(
        "/admin/api/config",
        json={
            "values": {"web_search": "tavily", "web_fetch": True},
            "secrets": {"web_search_api_key": "tvly-secret"},
        },
    )
    assert saved.status_code == 200
    assert "tvly-secret" not in saved.text
    assert saved.json()["secrets_set"]["web_search_api_key"] is True
    assert saved.json()["values"]["web_search"] == "tavily"

    restored = client.put(
        "/admin/api/config", json={"values": {"web_search": "", "web_fetch": ""}}
    ).json()
    assert restored["values"]["web_search"] == "off"
    assert restored["values"]["web_fetch"] is False
