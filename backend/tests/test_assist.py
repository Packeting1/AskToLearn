"""POST /assist：老师提示只给一句，失败或太频繁时安静地不给。"""

import dataclasses
import logging
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic_ai import Agent
from pydantic_ai.messages import ModelMessage, ModelRequest, ModelResponse, TextPart, UserPromptPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from asktolearn.agents.prompts import ASSIST_INSTRUCTIONS
from asktolearn.api.assist import ASSIST_MIN_INTERVAL, MAX_HINT_CHARS
from asktolearn.api.board import MinInterval
from asktolearn.app import create_app
from asktolearn.config import OFFLINE_MODEL, Settings

HINT = "先想想导数的定义。"


def _client(
    reply: str | Exception = HINT, *, clock: Callable[[], float] | None = None
) -> tuple[TestClient, list[ModelMessage]]:
    seen: list[ModelMessage] = []

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        seen[:] = messages
        if isinstance(reply, Exception):
            raise reply
        return ModelResponse(parts=[TextPart(reply)])

    app = create_app(Settings(llm_model=OFFLINE_MODEL))
    app.state.services = dataclasses.replace(
        app.state.services, tutor_agent=Agent(FunctionModel(respond), deps_type=type(None))
    )
    if clock is not None:
        app.state.assist_limiter = MinInterval(ASSIST_MIN_INTERVAL, clock)
    return TestClient(app, "http://localhost"), seen


def _assist(client: TestClient, **body: Any) -> Any:
    return client.post("/assist", json={"trigger": "stuck_question", **body})


def _prompt(messages: list[ModelMessage]) -> str:
    request = messages[0]
    assert isinstance(request, ModelRequest)
    (prompt,) = [part for part in request.parts if isinstance(part, UserPromptPart)]
    return str(prompt.content)


def test_a_hint_is_returned() -> None:
    client, _ = _client()

    response = _assist(client)

    assert response.status_code == 200
    assert response.json() == {"hint": HINT}


def test_the_model_sees_the_trigger_level_and_question() -> None:
    client, seen = _client()

    _assist(
        client,
        trigger="repeated_wrong",
        level=2,
        question="求极限 lim(x->0) sin x / x",
        options=["0", "1", "不存在"],
        concept="夹逼准则",
        elapsed_ms=95_000,
        excerpt="等价无穷小只能用在乘除里。",
        view={"screen": "bank", "question_id": "q1"},
        learning={"due_count": 3, "today_done": 1, "today_total": 2},
    )

    prompt = _prompt(seen)
    for expected in (
        "repeated_wrong",
        "提示级别：2",
        "求极限 lim(x->0) sin x / x",
        "考点：夹逼准则",
        "已经停留：95 秒",
        "等价无穷小只能用在乘除里。",
        "A. 0",
        "学生正在「题库」面板，看题目 q1",
        "今天计划 2 项完成 1 项；到期复习 3 个",
    ):
        assert expected in prompt


@pytest.mark.parametrize("reply", ["OK", "ok。", "OK，先自己算", "  ", ""])
def test_ok_or_empty_means_no_hint(reply: str) -> None:
    client, _ = _client(reply)

    assert _assist(client).json() == {"hint": None}


def test_the_hint_is_stripped_and_cut_to_the_limit() -> None:
    client, _ = _client("  " + "字" * 100)

    hint = _assist(client).json()["hint"]

    assert hint == "字" * MAX_HINT_CHARS


def test_a_model_failure_is_not_an_error(caplog: pytest.LogCaptureFixture) -> None:
    client, _ = _client(RuntimeError("boom"))

    with caplog.at_level(logging.WARNING):
        response = _assist(client)

    assert response.status_code == 200
    assert response.json() == {"hint": None}
    assert "老师提示生成失败" in caplog.text


def test_calls_closer_than_the_minimum_interval_get_an_empty_hint() -> None:
    now = [100.0]
    client, _ = _client(clock=lambda: now[0])

    assert _assist(client).json() == {"hint": HINT}
    now[0] += ASSIST_MIN_INTERVAL - 0.1
    assert _assist(client).json() == {"hint": None}
    now[0] += 0.2
    assert _assist(client).json() == {"hint": HINT}


@pytest.mark.parametrize(
    "body",
    [
        {"trigger": "stuck_question", "level": 4},
        {"trigger": "not-a-trigger"},
        {"trigger": "stuck_question", "excerpt": "字" * 1001},
    ],
)
def test_bad_requests_are_rejected(body: dict[str, Any]) -> None:
    client, _ = _client()

    assert client.post("/assist", json=body).status_code == 422


def test_the_instructions_keep_the_hint_ladder_and_forbid_the_final_answer() -> None:
    for expected in ("level 1", "level 2", "level 3", "不直接给最终答案", "不寒暄", "OK"):
        assert expected in ASSIST_INSTRUCTIONS


def test_capabilities_advertise_assist() -> None:
    client, _ = _client()

    assert client.get("/capabilities").json()["assist"] is True
