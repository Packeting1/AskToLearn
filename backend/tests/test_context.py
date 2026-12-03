"""环境信息（client_context）的校验、描述，以及随 /chat 注入提示词。"""

import logging
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic_ai.messages import ModelMessage
from pydantic_ai.models.function import AgentInfo, FunctionModel

from asktolearn.agents.context import (
    DETAIL_LINES,
    ClientContext,
    describe_context,
    parse_client_context,
)
from asktolearn.app import create_app
from asktolearn.config import Settings

NOW = datetime(2026, 12, 1, 15, 30, tzinfo=UTC)


def test_a_valid_context_is_parsed_and_unknown_fields_are_ignored() -> None:
    context = parse_client_context(
        {
            "board": {"strokes": 12, "updated_at": "2026-12-01T15:20:00Z"},
            "file": {"name": "高数.pdf", "page": 3},
            "local_time": "2026-12-01T23:30:00+08:00",
            "theme": "dark",
        }
    )

    assert context is not None
    assert context.board is not None
    assert context.board.strokes == 12
    assert context.file is not None
    assert context.file.page == 3


@pytest.mark.parametrize(
    "value",
    [
        "board",
        {"board": {"strokes": -1}},
        {"board": {"strokes": "many"}},
        {"file": {"name": ""}},
        {"file": {"name": "a.pdf", "page": 0}},
        {"local_time": "yesterday"},
        {"local_time": "2026-12-01T15:30:00"},
        {"view": {"screen": "home"}},
        {"view": {"screen": "bank", "tab": "x" * 21}},
        {"view": {"screen": "bank", "question_id": "x" * 81}},
        {"view": {"screen": "bank", "exam_id": "x" * 81}},
        {"quiz": {"attempts": 21}},
        {"quiz": {"result": "half"}},
        {"learning": {"weak_topics": ["极限"] * 6}},
        {"learning": {"weak_topics": ["x" * 31]}},
        {"learning": {"due_count": -1}},
        {"learning": {"exam_days_left": 3651}},
        {"learning": {"today_done": -1}},
        {"selection": {"text": "", "source": "chat"}},
        {"selection": {"text": "x" * 201, "source": "chat"}},
        {"selection": {"text": "一段话", "source": "clipboard"}},
    ],
)
def test_a_bad_context_is_dropped_with_a_warning(
    value: object, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.WARNING):
        assert parse_client_context(value) is None

    assert "client_context" in caplog.text


def test_no_context_is_not_a_warning(caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.WARNING):
        assert parse_client_context(None) is None

    assert caplog.text == ""


def test_the_context_is_described_in_a_line_or_two() -> None:
    context = ClientContext.model_validate(
        {
            "board": {"strokes": 12, "updated_at": "2026-12-01T15:20:00Z"},
            "file": {"name": "高数.pdf", "page": 3},
            "local_time": NOW.isoformat(),
        }
    )

    assert describe_context(context) == (
        "学生开着画板（12 笔，10 分钟前改过）。\n"
        "学生正在读文件《高数.pdf》第 3 页。\n"
        "学生本地时间：2026-12-01 15:30。"
    )


def test_missing_parts_are_left_out() -> None:
    assert describe_context(None) is None
    assert describe_context(ClientContext()) is None
    assert describe_context(ClientContext.model_validate({"board": {"strokes": 0}})) is None
    only_file = ClientContext.model_validate({"file": {"name": "a.png"}})
    assert describe_context(only_file) == "学生正在读文件《a.png》。"


def test_view_learning_and_selection_are_described() -> None:
    context = ClientContext.model_validate(
        {
            "view": {"screen": "exam", "tab": "exam", "question_id": "2019-math2-3"},
            "quiz": {
                "concept": "极限",
                "answered": True,
                "result": "wrong",
                "attempts": 2,
            },
            "learning": {
                "due_count": 12,
                "weak_topics": ["极限", "导数"],
                "today_done": 1,
                "today_total": 3,
                "overdue": 2,
                "exam_days_left": 9,
            },
            "selection": {"text": "当 x 趋于 0 时，函数值……", "source": "file"},
            "board": {"strokes": 2},
            "file": {"name": "高数.pdf", "page": 3},
            "local_time": NOW.isoformat(),
        }
    )

    assert describe_context(context) == (
        "学生正在「真题」面板（模拟考页签），看题目 2019-math2-3（考点：极限），"
        "这题已经答错 2 次。\n"
        "今天计划 3 项完成 1 项，2 项逾期；到期复习 12 个；薄弱点：极限、导数；距考试 9 天。\n"
        "学生选中了一段话并问：「当 x 趋于 0 时，函数值……」。\n"
        "学生开着画板（2 笔）。\n"
        "学生正在读文件《高数.pdf》第 3 页。\n"
        "学生本地时间：2026-12-01 15:30。"
    )


def test_a_view_without_a_question_id_does_not_invent_one() -> None:
    context = ClientContext.model_validate({"view": {"screen": "bank"}})

    assert describe_context(context) == "学生正在「题库」面板。"


def test_quiz_without_a_view_is_described_as_a_question() -> None:
    context = ClientContext.model_validate(
        {"quiz": {"concept": "极限", "answered": True, "result": "wrong", "attempts": 2}}
    )

    assert describe_context(context) == "学生正在做一道题（考点：极限），这题已经答错 2 次。"


def test_learning_alone_is_one_line() -> None:
    context = ClientContext.model_validate(
        {"learning": {"today_done": 2, "today_total": 3, "overdue": 1, "due_count": 5}}
    )

    assert describe_context(context) == "今天计划 3 项完成 2 项，1 项逾期；到期复习 5 个。"


def test_empty_v2_state_adds_no_line() -> None:
    assert describe_context(ClientContext.model_validate({"quiz": {}, "learning": {}})) is None
    assert (
        describe_context(
            ClientContext.model_validate({"selection": {"text": "   ", "source": "chat"}})
        )
        is None
    )


def test_an_edit_in_the_future_is_not_a_negative_number_of_minutes() -> None:
    context = ClientContext.model_validate(
        {
            "board": {"strokes": 3, "updated_at": "2026-12-01T16:00:00Z"},
            "local_time": NOW.isoformat(),
        }
    )

    assert "刚刚改过" in (describe_context(context) or "")


def _recording_model(seen: list[str]) -> FunctionModel:
    async def respond(messages: list[ModelMessage], info: AgentInfo) -> AsyncIterator[str]:
        seen.append(info.instructions or "")
        yield "好"

    return FunctionModel(stream_function=respond)


def _chat(client: TestClient, seen: list[str], **extra: Any) -> int:
    body = {
        "id": "chat-1",
        "trigger": "submit-message",
        "messages": [{"id": "u1", "role": "user", "parts": [{"type": "text", "text": "这道题"}]}],
        **extra,
    }
    with client.app.state.services.tutor_agent.override(model=_recording_model(seen)):  # type: ignore[attr-defined]
        return client.post("/chat", json=body).status_code


def _client(tmp_path: Path) -> TestClient:
    settings = Settings(llm_model="mock", memory_enabled=True, memory_path=tmp_path / "m.db")
    return TestClient(create_app(settings), "http://localhost")


def test_the_context_reaches_the_prompt_of_that_request_only(tmp_path: Path) -> None:
    client = _client(tmp_path)
    seen: list[str] = []
    context = {"file": {"name": "高数.pdf", "page": 3}, "local_time": NOW.isoformat()}

    assert _chat(client, seen, client_context=context) == 200
    assert _chat(client, seen) == 200

    assert "学生正在读文件《高数.pdf》第 3 页。" in seen[0]
    assert "学生本地时间：2026-12-01 15:30。" in seen[0]
    assert "学生正在读文件" not in seen[1]


def test_a_bad_context_does_not_fail_the_chat(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    seen: list[str] = []

    with caplog.at_level(logging.WARNING):
        status = _chat(_client(tmp_path), seen, client_context={"board": {"strokes": "x"}})

    assert status == 200
    assert seen
    assert "学生开着画板" not in seen[0]
    assert "client_context" in caplog.text


@pytest.mark.parametrize("detail", ["brief", "deep"])
def test_detail_adds_one_line(detail: str) -> None:
    context = ClientContext.model_validate({"detail": detail})

    assert describe_context(context) == DETAIL_LINES[detail]


def test_standard_detail_adds_nothing() -> None:
    assert describe_context(ClientContext.model_validate({"detail": None})) is None


def test_an_unknown_detail_drops_the_whole_context(caplog: pytest.LogCaptureFixture) -> None:
    value = {"detail": "essay", "file": {"name": "a.pdf"}}

    with caplog.at_level(logging.WARNING):
        assert parse_client_context(value) is None

    assert "client_context" in caplog.text
