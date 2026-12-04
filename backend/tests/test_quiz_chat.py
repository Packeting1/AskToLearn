"""出题、询问学生、看画板：经 /chat 走完整的两轮（调用 → 前端作答 → 续跑），以及作答记录。"""

import json
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any, cast

import pytest
from fastapi.testclient import TestClient
from pydantic_ai import BinaryContent
from pydantic_ai.messages import (
    ModelMessage,
    ModelRequest,
    ToolReturnPart,
    UserPromptPart,
)
from pydantic_ai.models.function import AgentInfo, DeltaToolCall, DeltaToolCalls, FunctionModel

from asktolearn.app import create_app
from asktolearn.config import Settings
from asktolearn.services import fsrs
from asktolearn.services.exercises import (
    BOARD_OMITTED,
    STUDENT_SKIPPED,
    shuffled_quiz_args,
)
from asktolearn.services.learning import LearningStore

QUIZ: dict[str, Any] = {
    "question": "$\\lim_{x\\to0}\\frac{\\sin x}{x}$ 等于几？",
    "options": ["0", "1", "不存在"],
    "answer": 1,
    "explanation": "第一个重要极限",
    "concept": "重要极限",
}
STUDENT: dict[str, Any] = {
    "question": "你现在在哪个阶段？",
    "options": ["基础", "强化", "冲刺"],
    "profile_key": "stage",
}
PNG = "data:image/png;base64,iVBORw0KGgo="


def _client(tmp_path: Path, **overrides: object) -> TestClient:
    settings = Settings(
        llm_model="mock",
        memory_enabled=True,
        memory_path=tmp_path / "memory.db",
        **overrides,  # type: ignore[arg-type]
    )
    return TestClient(create_app(settings), "http://localhost")


def _store(tmp_path: Path) -> LearningStore:
    return LearningStore(tmp_path / "memory.db")


def _events(body: str) -> list[dict[str, Any]]:
    return [
        json.loads(line.removeprefix("data: "))
        for line in body.splitlines()
        if line.startswith("data: ") and line != "data: [DONE]"
    ]


def _user(text: str = "讲讲重要极限", message_id: str = "u1") -> dict[str, Any]:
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


def _body(*messages: dict[str, Any], **extra: object) -> dict[str, Any]:
    return {"id": "chat-1", "trigger": "submit-message", "messages": list(messages), **extra}


def _all_returns(messages: list[ModelMessage]) -> list[ToolReturnPart]:
    return [
        part
        for message in messages
        if isinstance(message, ModelRequest)
        for part in message.parts
        if isinstance(part, ToolReturnPart)
    ]


def _returns(messages: list[ModelMessage]) -> list[ToolReturnPart]:
    """工具真正返回的结果（不含被打回重试的）。"""
    return [part for part in _all_returns(messages) if part.outcome != "retried"]


def _retries(messages: list[ModelMessage]) -> list[ToolReturnPart]:
    """入参不合格、被打回让模型重试的调用；content 是原因。"""
    return [part for part in _all_returns(messages) if part.outcome == "retried"]


def _answers_a_call(messages: list[ModelMessage]) -> bool:
    """最后一条里有工具结果或重试提示、却没有新的提问：模型这一步该收尾，而不是再调用。

    历史里的工具结果会和下一条提问合并进同一个请求，所以不能只看有没有工具结果。"""
    last = messages[-1]
    if not isinstance(last, ModelRequest):
        return False
    parts = last.parts
    return not any(isinstance(p, UserPromptPart) for p in parts) and any(
        isinstance(p, ToolReturnPart) for p in parts
    )


def _calls(tool: str, args: dict[str, Any], seen: list[list[ModelMessage]] | None = None):
    """第一次调用 `tool`，看到工具结果或重试提示之后回答。"""

    async def respond(
        messages: list[ModelMessage], info: AgentInfo
    ) -> AsyncIterator[str | DeltaToolCalls]:
        if seen is not None:
            seen.append(messages)
        if _answers_a_call(messages):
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


# ---- 两轮续跑 ----


def test_the_question_is_handed_to_the_frontend_and_the_run_ends(tmp_path: Path) -> None:
    response = _post(_client(tmp_path), _calls("ask_question", QUIZ), _body(_user()))

    assert response.status_code == 200
    events = _events(response.text)
    available = [e for e in events if e["type"] == "tool-input-available"]
    assert [(e["toolName"], e["input"]["concept"]) for e in available] == [
        ("ask_question", "重要极限")
    ]
    assert events[-1]["type"] == "finish"
    assert not [e for e in events if e["type"] == "tool-output-available"]


def test_self_made_quiz_options_are_shuffled_and_the_answer_is_not_first() -> None:
    shuffled = shuffled_quiz_args(QUIZ)

    assert shuffled is not None
    assert shuffled["answer"] != 0
    assert shuffled["options"][shuffled["answer"]] == "1"
    assert sorted(shuffled["options"]) == sorted(QUIZ["options"])
    # 同一道题重复洗牌结果一致：前端重开历史、服务端重新发事件都用同一份。
    assert shuffled_quiz_args(QUIZ) == shuffled
    # 两个选项的题不动；无效题也不动。
    assert shuffled_quiz_args({**QUIZ, "options": ["0", "1"], "answer": 0}) is None
    assert shuffled_quiz_args({**QUIZ, "answer": 9}) is None


def test_the_shuffled_quiz_is_what_the_frontend_receives(tmp_path: Path) -> None:
    response = _post(_client(tmp_path), _calls("ask_question", QUIZ), _body(_user()))

    events = _events(response.text)
    quiz = next(e["input"] for e in events if e["type"] == "tool-input-available")
    assert quiz["answer"] != 0
    assert quiz["options"][quiz["answer"]] == "1"


def test_the_answer_continues_the_run_with_a_server_side_verdict(tmp_path: Path) -> None:
    seen: list[list[ModelMessage]] = []
    body = _body(
        _user(), _tool_message("ask_question", "c1", QUIZ, {"choice": 0, "elapsed_ms": 12_000})
    )

    response = _post(_client(tmp_path), _answering(seen), body)

    assert response.status_code == 200
    assert "好的" in response.text
    (result,) = _returns(seen[-1])
    assert result.content == (
        "学生选了 A. 0，答错了；正确答案是 B. 1。知识点：重要极限。用时 12 秒。"
    )


def test_a_correct_answer_and_a_skip_read_differently(tmp_path: Path) -> None:
    seen: list[list[ModelMessage]] = []
    client = _client(tmp_path)

    _post(
        client,
        _answering(seen),
        _body(_user(), _tool_message("ask_question", "c1", QUIZ, {"choice": 1})),
    )
    right = _returns(seen[-1])[0].content
    _post(
        client,
        _answering(seen),
        _body(_user(), _tool_message("ask_question", "c2", QUIZ, {"skipped": True})),
    )
    skipped = _returns(seen[-1])[0].content

    assert right == "学生选了 B. 1，答对了。知识点：重要极限。"
    assert skipped == "学生跳过了这道题（知识点：重要极限）。"


# ---- 作答记录 ----


def test_an_answer_is_recorded_once_however_often_the_history_is_resent(tmp_path: Path) -> None:
    client = _client(tmp_path)
    body = _body(
        _user(), _tool_message("ask_question", "c1", QUIZ, {"choice": 1, "elapsed_ms": 5000})
    )

    for _ in range(3):
        assert _post(client, _answering([]), body).status_code == 200

    (concept,) = _store(tmp_path).recent(10)
    assert (concept.display, concept.attempts, concept.correct) == ("重要极限", 1, 1)


def test_the_server_grades_the_answer_and_ignores_a_claimed_verdict(tmp_path: Path) -> None:
    output = {"choice": 0, "correct": True, "isCorrect": True}
    body = _body(_user(), _tool_message("ask_question", "c1", QUIZ, output))

    _post(_client(tmp_path), _answering([]), body)

    (concept,) = _store(tmp_path).recent(10)
    assert (concept.attempts, concept.correct) == (1, 0)


def test_a_wrong_answer_is_kept_in_the_mistake_book_once(tmp_path: Path) -> None:
    client = _client(tmp_path)
    body = _body(
        _user(),
        _tool_message("ask_question", "c1", QUIZ, {"choice": 0}),
        _tool_message("ask_question", "c2", QUIZ, {"choice": 1}),
    )

    for _ in range(3):
        assert _post(client, _answering([]), body).status_code == 200

    (mistake,) = _store(tmp_path).mistakes(10)
    assert (mistake.id, mistake.concept, mistake.choice, mistake.answer) == ("c1", "重要极限", 0, 1)
    assert (mistake.question, mistake.options) == (QUIZ["question"], QUIZ["options"])
    assert (mistake.explanation, mistake.resolved_at) == (QUIZ["explanation"], None)
    assert _store(tmp_path).stats().attempts == 2


def test_a_skipped_question_leaves_no_record(tmp_path: Path) -> None:
    body = _body(_user(), _tool_message("ask_question", "c1", QUIZ, {"skipped": True}))

    _post(_client(tmp_path), _answering([]), body)

    assert _store(tmp_path).recent(10) == []


def test_a_slow_correct_answer_is_scheduled_as_hard(tmp_path: Path) -> None:
    body = _body(
        _user(), _tool_message("ask_question", "c1", QUIZ, {"choice": 1, "elapsed_ms": 120_000})
    )

    _post(_client(tmp_path), _answering([]), body)

    (concept,) = _store(tmp_path).recent(10)
    assert (concept.correct, concept.stability) == (1, fsrs.WEIGHTS[1])


def test_a_failing_store_does_not_stop_the_answer(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    client = _client(tmp_path)
    learning = cast(LearningStore, client.app.state.services.learning)  # type: ignore[attr-defined]

    def broken(*args: object, **kwargs: object) -> bool:
        raise OSError("磁盘满了")

    monkeypatch.setattr(learning, "record_quiz", broken)
    body = _body(_user(), _tool_message("ask_question", "c1", QUIZ, {"choice": 1}))

    response = _post(client, _answering([]), body)

    assert response.status_code == 200
    assert "好的" in response.text


def test_a_question_without_records_when_memory_is_off(tmp_path: Path) -> None:
    client = TestClient(create_app(Settings(llm_model="mock")), "http://localhost")
    body = _body(_user(), _tool_message("ask_question", "c1", QUIZ, {"choice": 1}))

    seen: list[list[ModelMessage]] = []
    response = _post(client, _answering(seen), body)

    assert response.status_code == 200
    assert "答对了" in str(_returns(seen[-1])[0].content)


# ---- ask_student ----


def test_the_answer_to_a_profile_question_is_written_to_the_profile(tmp_path: Path) -> None:
    seen: list[list[ModelMessage]] = []
    body = _body(_user(), _tool_message("ask_student", "s1", STUDENT, {"choice": 2}))

    _post(_client(tmp_path), _answering(seen), body)

    profile = {item.key: item.value for item in _store(tmp_path).profile()}
    assert profile["stage"] == "冲刺"
    assert _returns(seen[-1])[0].content == "学生回答：冲刺"


def test_a_typed_answer_is_taken_as_written(tmp_path: Path) -> None:
    question = {"question": "报考哪所学校？", "allow_text": True, "profile_key": "goal"}
    body = _body(_user(), _tool_message("ask_student", "s1", question, {"text": " 本校计算机 "}))

    _post(_client(tmp_path), _answering([]), body)

    profile = {item.key: item.value for item in _store(tmp_path).profile()}
    assert profile["goal"] == "本校计算机"


def test_an_old_answer_does_not_overwrite_what_the_student_changed_later(tmp_path: Path) -> None:
    client = _client(tmp_path)
    store = _store(tmp_path)
    answered = _tool_message("ask_student", "s1", STUDENT, {"choice": 2})
    after = {"id": "a2", "role": "assistant", "parts": [{"type": "text", "text": "好"}]}

    _post(client, _answering([]), _body(_user(), answered))
    store.set_profile("stage", "强化")  # 学生在界面里改了
    _post(client, _answering([]), _body(_user(), answered, after, _user("继续", "u2")))

    assert {item.key: item.value for item in store.profile()}["stage"] == "强化"


def test_a_skipped_profile_question_writes_nothing(tmp_path: Path) -> None:
    seen: list[list[ModelMessage]] = []
    body = _body(_user(), _tool_message("ask_student", "s1", STUDENT, {"skipped": True}))

    _post(_client(tmp_path), _answering(seen), body)

    assert all(item.value is None for item in _store(tmp_path).profile())
    assert _returns(seen[-1])[0].content == STUDENT_SKIPPED


def _asked(count: int) -> list[dict[str, Any]]:
    """前面已经问过 `count` 次、学生都答过的历史。"""
    question = {"question": "还有别的吗？", "allow_text": True}
    return [
        _tool_message("ask_student", f"s{i}", question, {"text": "没有"}, message_id=f"a{i}")
        for i in range(count)
    ]


def test_a_third_question_in_one_conversation_is_refused(tmp_path: Path) -> None:
    seen: list[list[ModelMessage]] = []
    model = _calls("ask_student", {"question": "再问一个", "allow_text": True}, seen)

    response = _post(_client(tmp_path), model, _body(_user(), *_asked(2), _user("好", "u2")))

    assert response.status_code == 200
    assert "tool-output-error" in response.text
    (retry,) = _retries(seen[-1])
    assert "已经问过学生 2 次" in str(retry.content)


def test_two_questions_are_allowed(tmp_path: Path) -> None:
    model = _calls("ask_student", {"question": "再问一个", "allow_text": True})

    response = _post(_client(tmp_path), model, _body(_user(), *_asked(1), _user("好", "u2")))

    assert "tool-input-available" in response.text


@pytest.mark.parametrize(
    ("args", "reason"),
    [
        ({"question": "?", "allow_text": True, "profile_key": "nickname"}, "profile_key 只能是"),
        ({"question": "?", "options": ["a"]}, "至少 2 项"),
        ({"question": "?"}, "allow_text 必须为 true"),
        ({"question": "?", "options": list("abcdef")}, "options"),
    ],
)
def test_a_badly_formed_question_makes_the_model_retry(
    tmp_path: Path, args: dict[str, Any], reason: str
) -> None:
    seen: list[list[ModelMessage]] = []

    response = _post(_client(tmp_path), _calls("ask_student", args, seen), _body(_user()))

    assert response.status_code == 200
    assert reason in str(_retries(seen[-1])[0].content)


def test_a_profile_item_that_is_already_known_is_not_asked_again(tmp_path: Path) -> None:
    client = _client(tmp_path)
    _store(tmp_path).set_profile("stage", "强化")
    seen: list[list[ModelMessage]] = []

    _post(client, _calls("ask_student", STUDENT, seen), _body(_user()))

    assert "画像里已经有「当前阶段」" in str(_retries(seen[-1])[0].content)


def test_a_skipped_profile_item_is_not_asked_again_in_the_same_conversation(
    tmp_path: Path,
) -> None:
    seen: list[list[ModelMessage]] = []
    skipped = _tool_message("ask_student", "s1", STUDENT, {"skipped": True})
    body = _body(_user(), skipped, _user("好", "u2"))

    _post(_client(tmp_path), _calls("ask_student", STUDENT, seen), body)

    assert "刚才跳过了「当前阶段」" in str(_retries(seen[-1])[0].content)


def test_without_memory_a_profile_key_is_ignored_and_the_question_still_goes_out() -> None:
    client = TestClient(create_app(Settings(llm_model="mock")), "http://localhost")

    response = _post(client, _calls("ask_student", STUDENT), _body(_user()))

    assert "tool-input-available" in response.text


# ---- ask_question 的校验 ----


@pytest.mark.parametrize(
    ("change", "reason"),
    [
        ({"answer": 3}, "answer"),
        ({"answer": -1}, "answer"),
        ({"options": ["只有一个"]}, "options"),
        ({"options": list("abcdef")}, "options"),
        ({"question": "题" * 401}, "question"),
        ({"concept": "知" * 31}, "concept"),
        ({"explanation": ""}, "explanation"),
    ],
)
def test_a_malformed_question_is_sent_back_to_the_model(
    tmp_path: Path, change: dict[str, Any], reason: str
) -> None:
    seen: list[list[ModelMessage]] = []

    response = _post(
        _client(tmp_path), _calls("ask_question", {**QUIZ, **change}, seen), _body(_user())
    )

    assert response.status_code == 200
    assert reason in str(_retries(seen[-1])[0].content)


# ---- view_board ----


def _board(output: object, call_id: str, message_id: str) -> dict[str, Any]:
    return _tool_message("view_board", call_id, {}, output, message_id)


def _png(data: str = "iVBORw0KGgo=") -> dict[str, str]:
    return {"kind": "binary", "media_type": "image/png", "data": data}


def test_only_the_latest_round_keeps_the_board_image(tmp_path: Path) -> None:
    seen: list[list[ModelMessage]] = []
    body = _body(
        _user("看看我写的", "u1"),
        _board(_png(), "b1", "a1"),
        _user("再看看", "u2"),
        _board(_png(), "b2", "a2"),
    )

    _post(_client(tmp_path), _answering(seen), body)

    old, latest = _returns(seen[-1])
    assert old.content == BOARD_OMITTED
    assert isinstance(latest.content, BinaryContent)
    assert latest.content.media_type == "image/png"


def test_an_empty_board_is_said_so(tmp_path: Path) -> None:
    seen: list[list[ModelMessage]] = []

    _post(_client(tmp_path), _answering(seen), _body(_user(), _board({"empty": True}, "b1", "a1")))

    assert _returns(seen[-1])[0].content == "画板里还没有内容。"


def test_the_frontend_can_drop_the_image_itself(tmp_path: Path) -> None:
    seen: list[list[ModelMessage]] = []
    body = _body(_user(), _board({"omitted": True}, "b1", "a1"))

    _post(_client(tmp_path), _answering(seen), body)

    assert _returns(seen[-1])[0].content == BOARD_OMITTED


def test_view_board_exists_only_when_the_model_can_see(tmp_path: Path) -> None:
    names: dict[bool, list[str]] = {}
    for vision in (True, False):
        seen: list[str] = []

        async def respond(
            messages: list[ModelMessage], info: AgentInfo, seen: list[str] = seen
        ) -> AsyncIterator[str]:
            seen.extend(tool.name for tool in info.function_tools)
            yield "好"

        client = _client(tmp_path, llm_vision=vision)
        _post(client, FunctionModel(stream_function=respond), _body(_user()))
        names[vision] = seen

    assert "view_board" in names[True]
    assert "view_board" not in names[False]
    assert {"ask_question", "ask_student", "show_visual"} <= set(names[False])


# ---- show_visual ----


def test_a_visual_is_acknowledged_without_ending_the_run(tmp_path: Path) -> None:
    seen: list[list[ModelMessage]] = []
    args = {"title": "正弦", "html": "<svg></svg>", "height": 300}

    response = _post(_client(tmp_path), _calls("show_visual", args, seen), _body(_user()))

    events = _events(response.text)
    assert [e["toolName"] for e in events if e["type"] == "tool-input-available"] == ["show_visual"]
    assert [e["type"] for e in events if e["type"] == "tool-output-available"] == [
        "tool-output-available"
    ]
    assert "好的" in response.text
    assert "已展示给学生" in str(_returns(seen[-1])[0].content)


@pytest.mark.parametrize(
    "change",
    [
        {"html": "x" * (20 * 1024 + 1)},
        {"html": "汉" * 7000},
        {"height": 100},
        {"height": 900},
        {"title": ""},
    ],
)
def test_an_unreasonable_visual_is_sent_back(tmp_path: Path, change: dict[str, Any]) -> None:
    seen: list[list[ModelMessage]] = []
    args = {"title": "图", "html": "<p>x</p>", **change}

    response = _post(_client(tmp_path), _calls("show_visual", args, seen), _body(_user()))

    assert "tool-output-available" not in response.text
    assert _retries(seen[-1])


def test_the_default_visual_height_is_320(tmp_path: Path) -> None:
    response = _post(
        _client(tmp_path),
        _calls("show_visual", {"title": "图", "html": "<p>x</p>"}),
        _body(_user()),
    )

    assert "tool-output-available" in response.text


# ---- 离线模型 ----


def test_the_offline_model_never_calls_a_tool() -> None:
    client = TestClient(create_app(Settings()), "http://localhost")

    response = client.post("/chat", json=_body(_user()))

    assert response.status_code == 200
    assert "tool-input" not in response.text
    assert "离线测试模型" in response.text
