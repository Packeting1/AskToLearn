"""学习分析：以服务端数据为输入让模型写一份，限流、失败和"不回灌提示词"。"""

import dataclasses
import sqlite3
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any, cast

import pytest
from fastapi.testclient import TestClient
from pydantic_ai import Agent
from pydantic_ai.messages import ModelMessage, ModelRequest, ModelResponse, TextPart, UserPromptPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from asktolearn.api.analysis import ANALYSIS_MIN_INTERVAL
from asktolearn.api.board import MinInterval
from asktolearn.app import create_app
from asktolearn.config import OFFLINE_MODEL, Settings
from asktolearn.runtime import Services
from asktolearn.services.analysis import MAX_ANALYSES, AnalysisStore

TEXT = "## 现状\n做题还不多。"


def _client(tmp_path: Path, **overrides: object) -> TestClient:
    settings = Settings(
        llm_model="mock",
        memory_enabled=True,
        memory_path=tmp_path / "memory.db",
        **overrides,  # type: ignore[arg-type]
    )
    return TestClient(create_app(settings), "http://localhost")


def _services(client: TestClient) -> Services:
    return cast(Services, client.app.state.services)  # type: ignore[attr-defined]


def _answer(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
    return ModelResponse(parts=[TextPart(TEXT)])


def _prompt(messages: list[ModelMessage]) -> str:
    request = messages[0]
    assert isinstance(request, ModelRequest)
    parts = [part for part in request.parts if isinstance(part, UserPromptPart)]
    return "\n".join(str(part.content) for part in parts)


def _seed(tmp_path: Path, client: TestClient) -> None:
    learning = _services(client).learning
    assert learning is not None
    learning.set_profile("goal", "本校计算机")
    learning.record_quiz("c1", "数列", False, at=None)
    learning.record_quiz("c2", "数列", False, at=None)


def _analysis_rows(tmp_path: Path) -> int:
    AnalysisStore(tmp_path / "memory.db").latest()  # 第一次连接时才建表
    with sqlite3.connect(tmp_path / "memory.db") as connection:
        return connection.execute("SELECT COUNT(*) FROM analysis").fetchone()[0]


def test_without_data_the_analysis_is_refused(tmp_path: Path) -> None:
    client = _client(tmp_path)
    assert client.post("/learning/analysis").status_code == 409


def test_the_model_writes_the_analysis_from_server_side_data(tmp_path: Path) -> None:
    client = _client(tmp_path)
    _seed(tmp_path, client)
    client.post("/survey/sections", json={"subject": "数学二"})
    client.put("/survey/answers", json={"answers": {"math2-极限与连续": 1}})
    seen: list[list[ModelMessage]] = []

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        seen.append(messages)
        return ModelResponse(parts=[TextPart(TEXT)])

    client.app.state.services = dataclasses.replace(  # type: ignore[attr-defined]
        _services(client), tutor_agent=Agent(FunctionModel(respond), deps_type=type(None))
    )

    # 客户端能传的只有空请求体：传什么都当没传
    response = client.post("/learning/analysis", json={"profile": "假的目标院校"})

    assert response.status_code == 200
    body = response.json()["analysis"]
    assert body["text"] == TEXT and body["created_at"]
    prompt = _prompt(seen[0])
    assert "本校计算机" in prompt
    assert "数列" in prompt
    assert "数学二：极限与连续 学过但没掌握" in prompt
    assert "假的目标院校" not in prompt
    assert client.get("/learning/analysis").json()["analysis"]["text"] == TEXT


def test_only_the_latest_ten_analyses_are_kept(tmp_path: Path) -> None:
    store = AnalysisStore(tmp_path / "memory.db")

    for index in range(MAX_ANALYSES + 2):
        store.add(f"第 {index} 份")

    latest = store.latest()
    assert latest is not None and latest.text == f"第 {MAX_ANALYSES + 1} 份"
    assert _analysis_rows(tmp_path) == MAX_ANALYSES


def test_a_failing_model_answers_503(tmp_path: Path) -> None:
    client = _client(tmp_path)
    _seed(tmp_path, client)

    def broken(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        raise RuntimeError("网关超时")

    client.app.state.services = dataclasses.replace(  # type: ignore[attr-defined]
        _services(client), tutor_agent=Agent(FunctionModel(broken), deps_type=type(None))
    )

    response = client.post("/learning/analysis")

    assert response.status_code == 503
    detail = response.json()["detail"]
    assert "模型没能写出分析" in detail
    # 上游的错误原文可能带地址或响应体，只进日志，不展示给学生。
    assert "网关超时" not in detail
    assert _analysis_rows(tmp_path) == 0


def test_a_slow_model_gives_up(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("asktolearn.services.analysis.ANALYSIS_TIMEOUT", 0.05)
    client = _client(tmp_path)
    _seed(tmp_path, client)

    async def slow(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        import asyncio

        await asyncio.sleep(1)
        return ModelResponse(parts=[TextPart(TEXT)])

    client.app.state.services = dataclasses.replace(  # type: ignore[attr-defined]
        _services(client), tutor_agent=Agent(FunctionModel(slow), deps_type=type(None))
    )

    assert client.post("/learning/analysis").status_code == 503


def test_asking_again_inside_the_interval_is_429(tmp_path: Path) -> None:
    now = [100.0]
    client = _client(tmp_path)
    _seed(tmp_path, client)
    client.app.state.analysis_limiter = MinInterval(  # type: ignore[attr-defined]
        ANALYSIS_MIN_INTERVAL, lambda: now[0]
    )
    client.app.state.services = dataclasses.replace(  # type: ignore[attr-defined]
        _services(client), tutor_agent=Agent(FunctionModel(_answer), deps_type=type(None))
    )

    assert client.post("/learning/analysis").status_code == 200
    now[0] += ANALYSIS_MIN_INTERVAL - 0.1
    assert client.post("/learning/analysis").status_code == 429
    now[0] += 0.2
    assert client.post("/learning/analysis").status_code == 200


def test_a_refused_request_does_not_use_up_the_interval(tmp_path: Path) -> None:
    now = [100.0]
    client = _client(tmp_path)
    client.app.state.analysis_limiter = MinInterval(  # type: ignore[attr-defined]
        ANALYSIS_MIN_INTERVAL, lambda: now[0]
    )

    assert client.post("/learning/analysis").status_code == 409
    _seed(tmp_path, client)
    client.app.state.services = dataclasses.replace(  # type: ignore[attr-defined]
        _services(client), tutor_agent=Agent(FunctionModel(_answer), deps_type=type(None))
    )

    assert client.post("/learning/analysis").status_code == 200


def test_the_offline_model_still_writes_something(tmp_path: Path) -> None:
    client = TestClient(
        create_app(
            Settings(
                llm_model=OFFLINE_MODEL,
                memory_enabled=True,
                memory_path=tmp_path / "memory.db",
            )
        ),
        "http://localhost",
    )
    _seed(tmp_path, client)

    response = client.post("/learning/analysis")

    assert response.status_code == 200
    assert "离线测试模型" in response.json()["analysis"]["text"]


def test_the_analysis_never_reaches_the_chat_prompt(tmp_path: Path) -> None:
    client = _client(tmp_path)
    _seed(tmp_path, client)
    client.app.state.services = dataclasses.replace(  # type: ignore[attr-defined]
        _services(client), tutor_agent=Agent(FunctionModel(_answer), deps_type=type(None))
    )
    assert client.post("/learning/analysis").status_code == 200

    instructions: list[str] = []

    async def chat(messages: list[ModelMessage], info: AgentInfo) -> AsyncIterator[str]:
        instructions.append(info.instructions or "")
        yield "好"

    body: dict[str, Any] = {
        "id": "chat-1",
        "trigger": "submit-message",
        "messages": [{"id": "u1", "role": "user", "parts": [{"type": "text", "text": "讲讲极限"}]}],
    }
    # 同一份记忆库上的新客户端：分析已经存下，这次走真正的辅导 Agent
    reading = _client(tmp_path)
    with _services(reading).tutor_agent.override(model=FunctionModel(stream_function=chat)):
        assert reading.post("/chat", json=body).status_code == 200

    assert instructions and "## 现状" not in instructions[0]
    assert "做题还不多" not in instructions[0]


def test_analysis_needs_the_token_and_memory(tmp_path: Path) -> None:
    assert _client(tmp_path, access_token="secret").get("/learning/analysis").status_code == 401
    assert TestClient(create_app(Settings())).get("/learning/analysis").status_code == 501
    assert TestClient(create_app(Settings())).post("/learning/analysis").status_code == 501
