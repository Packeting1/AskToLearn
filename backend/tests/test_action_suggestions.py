"""AI 的主动建议（propose_action）：交给前端、限次、去重、白名单校验，以及交回结果的措辞。

建议卡本身由前端执行（打开学习 / 计划 / 真题 / …），后端只做入参校验和计数，不执行任何动作。
"""

import json
from collections.abc import AsyncIterator
from datetime import date
from pathlib import Path
from typing import Any, get_args

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from pydantic_ai.messages import (
    ModelMessage,
    ModelRequest,
    ToolReturnPart,
    UserPromptPart,
)
from pydantic_ai.models.function import AgentInfo, DeltaToolCall, DeltaToolCalls, FunctionModel

from asktolearn.agents.prompts import SUGGEST
from asktolearn.agents.tools import PROPOSE_ACTION_DESCRIPTION
from asktolearn.app import create_app
from asktolearn.config import Settings
from asktolearn.services.actions import (
    ACCEPTED,
    ACTION_PARAMS,
    ACTIONS,
    DECLINED,
    MAX_CONCEPTS,
    ActionName,
    ProposeActionInput,
)

SUGGESTION: dict[str, Any] = {
    "action": "open_plan",
    "title": "把接下来两周的计划定下来",
    "detail": "你刚做完一套卷，正好按这次的弱项排一下每天做什么。",
}


def _client(tmp_path: Path, **overrides: object) -> TestClient:
    settings = Settings(
        llm_model="mock",
        memory_enabled=True,
        memory_path=tmp_path / "memory.db",
        **overrides,  # type: ignore[arg-type]
    )
    return TestClient(create_app(settings), "http://localhost")


def _events(body: str) -> list[dict[str, Any]]:
    return [
        json.loads(line.removeprefix("data: "))
        for line in body.splitlines()
        if line.startswith("data: ") and line != "data: [DONE]"
    ]


def _user(text: str = "讲讲极限", message_id: str = "u1") -> dict[str, Any]:
    return {"id": message_id, "role": "user", "parts": [{"type": "text", "text": text}]}


def _tool_message(
    name: str,
    call_id: str,
    args: dict[str, Any],
    output: object | None = None,
    message_id: str = "a1",
) -> dict[str, Any]:
    part: dict[str, Any] = {
        "type": f"tool-{name}",
        "toolCallId": call_id,
        "input": args,
        "state": "input-available" if output is None else "output-available",
    }
    if output is not None:
        part["output"] = output
    return {"id": message_id, "role": "assistant", "parts": [part]}


def _body(*messages: dict[str, Any]) -> dict[str, Any]:
    return {"id": "chat-1", "trigger": "submit-message", "messages": list(messages)}


def _all_returns(messages: list[ModelMessage]) -> list[ToolReturnPart]:
    return [
        part
        for message in messages
        if isinstance(message, ModelRequest)
        for part in message.parts
        if isinstance(part, ToolReturnPart)
    ]


def _retries(messages: list[ModelMessage]) -> list[ToolReturnPart]:
    return [part for part in _all_returns(messages) if part.outcome == "retried"]


def _results(messages: list[ModelMessage]) -> list[ToolReturnPart]:
    return [part for part in _all_returns(messages) if part.outcome != "retried"]


def _ends_the_run(messages: list[ModelMessage]) -> bool:
    """最后一条里有工具结果或重试提示、却没有新的提问：模型这一步该收尾。"""
    last = messages[-1]
    if not isinstance(last, ModelRequest):
        return False
    parts = last.parts
    return not any(isinstance(part, UserPromptPart) for part in parts) and any(
        isinstance(part, ToolReturnPart) for part in parts
    )


def _calls(tool: str, args: dict[str, Any], seen: list[list[ModelMessage]] | None = None):
    """第一次调用 `tool`，看到工具结果或重试提示之后回答。"""

    async def respond(
        messages: list[ModelMessage], info: AgentInfo
    ) -> AsyncIterator[str | DeltaToolCalls]:
        if seen is not None:
            seen.append(messages)
        if _ends_the_run(messages):
            yield "好的"
        else:
            yield {0: DeltaToolCall(name=tool, json_args=json.dumps(args))}

    return FunctionModel(stream_function=respond)


def _answering(seen: list[list[ModelMessage]]) -> FunctionModel:
    async def respond(messages: list[ModelMessage], info: AgentInfo) -> AsyncIterator[str]:
        seen.append(messages)
        yield "好的"

    return FunctionModel(stream_function=respond)


def _post(client: TestClient, model: FunctionModel, body: dict[str, Any]):
    with client.app.state.services.tutor_agent.override(model=model):  # type: ignore[attr-defined]
        return client.post("/chat", json=body)


def _suggestion(action: str = "open_bank", **params: object) -> ProposeActionInput:
    return ProposeActionInput.model_validate(
        {
            "action": action,
            "title": "去刷几道真题",
            "detail": "练手最快。",
            **params,
        }
    )


# ---- 交到前端 ----


def test_a_suggestion_is_handed_to_the_frontend_and_ends_the_run(tmp_path: Path) -> None:
    response = _post(_client(tmp_path), _calls("propose_action", SUGGESTION), _body(_user()))

    assert response.status_code == 200
    available = [e for e in _events(response.text) if e["type"] == "tool-input-available"]
    assert [(e["toolName"], e["input"]) for e in available] == [("propose_action", SUGGESTION)]
    # 卡片交给前端之后，这一轮不该继续写下去。
    assert '"type":"text-delta"' not in response.text


def test_the_tool_is_always_available_even_without_learning_or_a_bank() -> None:
    client = TestClient(create_app(Settings(llm_model="mock")), "http://localhost")

    response = _post(client, _calls("propose_action", SUGGESTION), _body(_user()))

    assert '"toolName":"propose_action"' in response.text


# ---- 限次与去重 ----


def _suggested(count: int, action: str = "open_bank") -> list[dict[str, Any]]:
    """前面已经给过 `count` 张建议卡的历史；学生置之不理的也算一张。"""
    item = {"action": action, "title": "去刷几道真题", "detail": "练手最快。"}
    return [
        _tool_message("propose_action", f"p{i}", item, {"accepted": False}, message_id=f"a{i}")
        for i in range(count)
    ]


def test_a_third_suggestion_in_one_conversation_is_refused(tmp_path: Path) -> None:
    seen: list[list[ModelMessage]] = []

    response = _post(
        _client(tmp_path),
        _calls("propose_action", SUGGESTION, seen),
        _body(_user(), *_suggested(2), _user("好", "u2")),
    )

    assert response.status_code == 200
    assert "tool-output-error" in response.text
    assert "已经给过 2 张建议卡" in str(_retries(seen[-1])[0].content)


def test_two_suggestions_are_allowed(tmp_path: Path) -> None:
    response = _post(
        _client(tmp_path),
        _calls("propose_action", SUGGESTION),
        _body(_user(), *_suggested(1), _user("好", "u2")),
    )

    assert "tool-input-available" in response.text


def test_the_same_entry_point_is_not_suggested_twice(tmp_path: Path) -> None:
    seen: list[list[ModelMessage]] = []
    earlier = _tool_message("propose_action", "p1", SUGGESTION, {"accepted": False})

    _post(
        _client(tmp_path),
        _calls("propose_action", SUGGESTION, seen),
        _body(_user(), earlier, _user("好", "u2")),
    )

    assert "同一个入口这次不要再提" in str(_retries(seen[-1])[0].content)


# ---- 入参校验 ----


@pytest.mark.parametrize(
    ("change", "reason"),
    [
        ({"action": "delete_everything"}, "action"),
        ({"action": "open_bank", "title": ""}, "title"),
        ({"action": "open_bank", "title": "题" * 41}, "title"),
        ({"action": "open_bank", "detail": ""}, "detail"),
        ({"action": "open_bank", "detail": "去" * 161}, "detail"),
    ],
)
def test_a_badly_formed_suggestion_is_sent_back_to_the_model(
    tmp_path: Path, change: dict[str, Any], reason: str
) -> None:
    seen: list[list[ModelMessage]] = []

    response = _post(
        _client(tmp_path),
        _calls("propose_action", {**SUGGESTION, **change}, seen),
        _body(_user()),
    )

    assert response.status_code == 200
    assert reason in str(_retries(seen[-1])[0].content)


@pytest.mark.parametrize(
    ("action", "extra"),
    [
        ("add_review_concept", {"concept": "极限"}),
        ("bookmark_answer", {"text": "极限存在的两个条件：左右极限都存在且相等。"}),
    ],
)
def test_the_reversible_actions_are_still_suggestions(
    tmp_path: Path, action: str, extra: dict[str, Any]
) -> None:
    args = {**SUGGESTION, "action": action, **extra}

    response = _post(_client(tmp_path), _calls("propose_action", args), _body(_user()))

    assert response.status_code == 200
    available = [e for e in _events(response.text) if e["type"] == "tool-input-available"]
    assert [(e["toolName"], e["input"]) for e in available] == [("propose_action", args)]


# ---- 参数 ----


def test_every_action_declares_its_parameters() -> None:
    assert set(ACTIONS) == set(ACTION_PARAMS)
    assert set(get_args(ActionName)) == set(ACTIONS)


@pytest.mark.parametrize("year", [1990, 2100])
def test_the_year_bounds_are_inclusive(year: int) -> None:
    assert _suggestion(year=year).year == year


@pytest.mark.parametrize("year", [1989, 2101])
def test_a_year_outside_the_bank_is_refused(year: int) -> None:
    with pytest.raises(ValidationError, match="year"):
        _suggestion(year=year)


def test_an_unknown_subject_is_refused() -> None:
    with pytest.raises(ValidationError, match="subject"):
        _suggestion(subject="math1")


@pytest.mark.parametrize(
    ("field", "limit", "action"),
    [
        ("topic", 30, "open_bank"),
        ("kind", 20, "open_bank"),
        ("question_id", 80, "open_bank"),
        ("tab", 20, "open_learning"),
        ("concept", 30, "add_review_concept"),
        ("text", 1000, "bookmark_answer"),
    ],
)
def test_string_parameters_stop_at_their_limit(field: str, limit: int, action: str) -> None:
    assert getattr(_suggestion(action, **{field: "字" * limit}), field) == "字" * limit
    with pytest.raises(ValidationError, match=field):
        _suggestion(action, **{field: "字" * (limit + 1)})


def test_concepts_are_limited_to_ten_and_each_to_thirty_chars() -> None:
    concepts = [f"知识点{i}" for i in range(MAX_CONCEPTS)]

    assert _suggestion("start_review", concepts=concepts).concepts == concepts
    with pytest.raises(ValidationError, match="concepts"):
        _suggestion("start_review", concepts=[*concepts, "多出来的"])
    with pytest.raises(ValidationError, match="concepts"):
        _suggestion("start_review", concepts=["字" * 31])


def test_action_parameters_serialize_for_the_frontend() -> None:
    item = _suggestion(
        "open_bank",
        year=2020,
        subject="math2",
        topic="极限",
        kind="single",
        question_id="2019-math2-3",
    )

    dumped = item.model_dump(mode="json", exclude_none=True)
    assert {key: dumped[key] for key in ("year", "subject", "topic", "kind", "question_id")} == {
        "year": 2020,
        "subject": "math2",
        "topic": "极限",
        "kind": "single",
        "question_id": "2019-math2-3",
    }


def test_a_date_parameter_serializes_as_an_iso_date() -> None:
    item = _suggestion("open_plan", date="2026-05-01")

    assert item.date == date(2026, 5, 1)
    assert item.model_dump(mode="json")["date"] == "2026-05-01"


def test_parameters_the_action_does_not_use_are_ignored() -> None:
    item = _suggestion(
        "bookmark_answer",
        text="要收藏的回答",
        year=2020,
        concepts=["极限"],
        concept="导数",
    )

    assert item.text == "要收藏的回答"
    assert item.year is None
    assert item.concepts == []
    assert item.concept is None


# ---- 交回的结果 ----


@pytest.mark.parametrize(
    ("output", "wording"),
    [({"accepted": True}, ACCEPTED), ({"accepted": False}, DECLINED), ("坏了", DECLINED)],
)
def test_the_decision_is_worded_for_the_model(tmp_path: Path, output: object, wording: str) -> None:
    body = _body(
        _user(), _tool_message("propose_action", "p1", SUGGESTION, output), _user("好", "u2")
    )
    seen: list[list[ModelMessage]] = []

    _post(_client(tmp_path), _answering(seen), body)

    assert _results(seen[-1])[0].content == wording
    # 模型看到的是这句话，不是 {"accepted": ...} 的原文。
    assert "accepted" not in str(_results(seen[-1])[0].content)


# ---- 提示词 ----


def test_the_suggest_section_names_every_action_it_may_propose() -> None:
    assert "propose_action" in SUGGEST
    for action in ACTIONS:
        assert action in SUGGEST
    assert "不要说「已经帮你打开了」" in SUGGEST
    assert "参数只在相关动作上有意义" in SUGGEST
    assert "无效的参数会被忽略" in SUGGEST
    assert "需要学生确认" in SUGGEST


def test_the_tool_description_lists_every_action_and_its_parameters() -> None:
    for action in ACTIONS:
        assert action in PROPOSE_ACTION_DESCRIPTION
    assert "year（1990–2100）" in PROPOSE_ACTION_DESCRIPTION
    assert "concepts（最多 10 个知识点，每个 ≤30 字）" in PROPOSE_ACTION_DESCRIPTION
