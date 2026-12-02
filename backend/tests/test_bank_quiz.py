"""真题出题（ask_bank_question）：交给前端、按库里的答案判分、记账与错题本、入门校验。"""

import json
import sqlite3
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic_ai.messages import ModelMessage, ModelRequest, ToolReturnPart
from pydantic_ai.models.function import AgentInfo, DeltaToolCall, DeltaToolCalls, FunctionModel

from asktolearn.app import create_app
from asktolearn.bank.models import ImportedPaper, ImportedQuestion, ImportedSection
from asktolearn.bank.store import BankStore
from asktolearn.config import Settings

SINGLE = "math2-2016-1"
MULTIPLE = "politics-2016-2"
TEXT = "politics-2016-3"


def _question(
    number: int,
    kind: str,
    *,
    options: tuple[str, ...] = (),
    answer: dict[str, Any] | None = None,
    topic: str = "加法",
) -> ImportedQuestion:
    return ImportedQuestion(
        number=number,
        kind=kind,
        stem=f"第 {number} 题：$1+1$ 等于几？",
        options=options,
        answer=answer or {},
        score=4.0,
        topic=topic,
        tags=(topic, "数学二"),
        explanation="解析：两边相等。",
        verify="ok",
    )


def _seed(bank: BankStore) -> None:
    bank.save_paper(
        ImportedPaper(
            subject="math2",
            year=2016,
            title="2016 数学二",
            score_total=4.0,
            duration_min=180,
            source="fixture",
            sections=(
                ImportedSection(
                    title="一、选择题",
                    kind="choice",
                    score=4.0,
                    questions=(
                        _question(
                            1, "choice", options=("1", "2", "3", "4"), answer={"choices": [1]}
                        ),
                    ),
                ),
            ),
        )
    )
    bank.save_paper(
        ImportedPaper(
            subject="politics",
            year=2016,
            title="2016 政治",
            score_total=8.0,
            duration_min=180,
            source="fixture",
            sections=(
                ImportedSection(
                    title="一、选择题",
                    kind="single",
                    score=8.0,
                    questions=(
                        _question(
                            2,
                            "multiple",
                            options=("甲", "乙", "丙", "丁"),
                            answer={"choices": [0, 2]},
                            topic="多选",
                        ),
                        _question(3, "analysis", answer={"text": "参考答案"}, topic="分析"),
                    ),
                ),
            ),
        )
    )


def _client(tmp_path: Path, **overrides: object) -> TestClient:
    settings = Settings(
        llm_model="mock",
        memory_enabled=True,
        memory_path=tmp_path / "memory.db",
        bank_path=tmp_path / "bank.db",
        bank_assets=tmp_path / "bank-assets",
        **overrides,  # type: ignore[arg-type]
    )
    # 先导入题库再建应用：真题工具在服务构建时按「题库已就绪」决定是否挂给模型。
    _seed(BankStore(settings.bank_path, settings.bank_assets))  # type: ignore[arg-type]
    app = create_app(settings)
    return TestClient(app, "http://localhost")


def _rows(tmp_path: Path, sql: str) -> list[tuple[Any, ...]]:
    with sqlite3.connect(tmp_path / "memory.db") as connection:
        return connection.execute(sql).fetchall()


def _events(body: str) -> list[dict[str, Any]]:
    return [
        json.loads(line.removeprefix("data: "))
        for line in body.splitlines()
        if line.startswith("data: ") and line != "data: [DONE]"
    ]


def _user(text: str = "来一道真题", message_id: str = "u1") -> dict[str, Any]:
    return {"id": message_id, "role": "user", "parts": [{"type": "text", "text": text}]}


def _tool_message(
    call_id: str, args: dict[str, Any], output: object | None = None
) -> dict[str, Any]:
    part: dict[str, Any] = {
        "type": "tool-ask_bank_question",
        "toolCallId": call_id,
        "input": args,
        "state": "input-available" if output is None else "output-available",
    }
    if output is not None:
        part["output"] = output
    return {"id": "a1", "role": "assistant", "parts": [part]}


def _body(*messages: dict[str, Any]) -> dict[str, Any]:
    return {"id": "chat-1", "trigger": "submit-message", "messages": list(messages)}


def _returns(messages: list[ModelMessage]) -> list[ToolReturnPart]:
    last = messages[-1]
    return (
        [part for part in last.parts if isinstance(part, ToolReturnPart)]
        if isinstance(last, ModelRequest)
        else []
    )


def _calls(args: dict[str, Any], seen: list[list[ModelMessage]] | None = None) -> FunctionModel:
    """先调 ask_bank_question，看到工具结果（或重试提示）之后收尾。"""

    async def respond(
        messages: list[ModelMessage], info: AgentInfo
    ) -> AsyncIterator[str | DeltaToolCalls]:
        if seen is not None:
            seen.append(messages)
        answered = any(part.outcome != "retried" for part in _returns(messages))
        if answered:
            yield "好的"
        else:
            yield {0: DeltaToolCall(name="ask_bank_question", json_args=json.dumps(args))}

    return FunctionModel(stream_function=respond)


def _answering(seen: list[list[ModelMessage]]) -> FunctionModel:
    async def respond(messages: list[ModelMessage], info: AgentInfo) -> AsyncIterator[str]:
        seen.append(messages)
        yield "好的"

    return FunctionModel(stream_function=respond)


def _post(client: TestClient, model: FunctionModel, body: dict[str, Any]):
    with client.app.state.services.tutor_agent.override(model=model):  # type: ignore[attr-defined]
        return client.post("/chat", json=body)


def _retries(messages: list[ModelMessage]) -> list[ToolReturnPart]:
    return [part for part in _returns(messages) if part.outcome == "retried"]


def test_the_question_is_handed_to_the_frontend_by_id(tmp_path: Path) -> None:
    response = _post(_client(tmp_path), _calls({"question_id": SINGLE}), _body(_user()))

    assert response.status_code == 200
    available = [e for e in _events(response.text) if e["type"] == "tool-input-available"]
    assert [(e["toolName"], e["input"]) for e in available] == [
        ("ask_bank_question", {"question_id": SINGLE})
    ]
    assert not [e for e in _events(response.text) if e["type"] == "tool-output-available"]


def test_the_verdict_comes_from_the_bank_answer(tmp_path: Path) -> None:
    seen: list[list[ModelMessage]] = []
    body = _body(_user(), _tool_message("c1", {"question_id": SINGLE}, {"choice": 0}))

    _post(_client(tmp_path), _answering(seen), body)

    (result,) = _returns(seen[-1])
    text = str(result.content)
    assert "2016 数学二 第 1 题（考点：加法）" in text
    assert "学生选了 A，答错了；参考答案是 B。" in text
    assert "第 1 题：$1+1$ 等于几？" in text
    assert "A. 1；B. 2；C. 3；D. 4" in text
    assert "解析：解析：两边相等。" in text


def test_a_right_answer_and_a_skip_read_differently(tmp_path: Path) -> None:
    seen: list[list[ModelMessage]] = []
    client = _client(tmp_path)

    _post(
        client,
        _answering(seen),
        _body(
            _user(),
            _tool_message("c1", {"question_id": SINGLE}, {"choice": 1, "elapsed_ms": 9000}),
        ),
    )
    right = str(_returns(seen[-1])[0].content)
    _post(
        client,
        _answering(seen),
        _body(_user(), _tool_message("c2", {"question_id": SINGLE}, {"skipped": True})),
    )
    skipped = str(_returns(seen[-1])[0].content)

    assert "学生选了 B，答对了。用时 9 秒。" in right
    assert "学生跳过了这道题；参考答案是 B。" in skipped


def test_a_multiple_choice_answer_is_judged_as_a_set(tmp_path: Path) -> None:
    seen: list[list[ModelMessage]] = []
    body = _body(_user(), _tool_message("c1", {"question_id": MULTIPLE}, {"choice": [2, 0]}))

    _post(_client(tmp_path), _answering(seen), body)

    assert "学生选了 AC，答对了。" in str(_returns(seen[-1])[0].content)


def test_the_same_attempt_is_recorded_once_with_the_frontend_attempt_id(tmp_path: Path) -> None:
    client = _client(tmp_path)
    body = _body(
        _user(),
        _tool_message("c1", {"question_id": SINGLE}, {"choice": 0, "elapsed_ms": 5000}),
    )
    # 前端在把输出交回来之前已经调过 /bank/attempts，attempt_id 就是工具调用 id。
    attempt = client.post(
        "/bank/attempts",
        json={"question_id": SINGLE, "attempt_id": "c1", "choice": 0, "elapsed_ms": 5000},
    )
    assert attempt.json()["correct"] is False

    for _ in range(3):
        assert _post(client, _answering([]), body).status_code == 200

    assert _rows(tmp_path, "SELECT attempts, correct FROM concepts") == [(1, 0)]
    mistakes = _rows(tmp_path, "SELECT tool_call_id, concept, question, choice FROM mistakes")
    assert mistakes == [("bank:c1", "加法", "第 1 题：$1+1$ 等于几？", 0)]


def test_a_multi_choice_mistake_records_mastery_only(tmp_path: Path) -> None:
    # 错题本里的快照是单选格式，多选存进去会显示成单选的错题。
    body = _body(_user(), _tool_message("c1", {"question_id": MULTIPLE}, {"choice": [0]}))

    _post(_client(tmp_path), _answering([]), body)

    assert _rows(tmp_path, "SELECT attempts, correct FROM concepts") == [(1, 0)]
    assert _rows(tmp_path, "SELECT tool_call_id FROM mistakes") == []


def test_the_mastery_uses_the_question_topic(tmp_path: Path) -> None:
    args = {"question_id": SINGLE, "concept": "随便写的"}
    body = _body(_user(), _tool_message("c1", args, {"choice": 1}))

    _post(_client(tmp_path), _answering([]), body)

    assert _rows(tmp_path, "SELECT display FROM concepts") == [("加法",)]


def test_the_answer_is_still_graded_without_learning_storage(tmp_path: Path) -> None:
    seen: list[list[ModelMessage]] = []
    client = TestClient(
        create_app(
            Settings(
                llm_model="mock",
                bank_path=tmp_path / "bank.db",
                bank_assets=tmp_path / "bank-assets",
            )
        ),
        "http://localhost",
    )
    _seed(BankStore(tmp_path / "bank.db", tmp_path / "bank-assets"))
    body = _body(_user(), _tool_message("c1", {"question_id": SINGLE}, {"choice": 0}))

    _post(client, _answering(seen), body)

    assert "答错了；参考答案是 B。" in str(_returns(seen[-1])[0].content)
    assert not (tmp_path / "memory.db").exists()


@pytest.mark.parametrize(
    ("args", "reason"),
    [
        ({"question_id": "math2-2016-99"}, "题库里没有这道题"),
        ({"question_id": TEXT}, "不是带参考答案的选择题"),
        ({"question_id": ""}, "question_id"),
    ],
)
def test_a_question_that_cannot_be_asked_makes_the_model_retry(
    tmp_path: Path, args: dict[str, Any], reason: str
) -> None:
    seen: list[list[ModelMessage]] = []
    client = _client(tmp_path)

    response = _post(client, _calls(args, seen), _body(_user()))

    assert response.status_code == 200
    assert reason in str(_retries(seen[-1])[0].content)


def test_a_retired_question_is_refused(tmp_path: Path) -> None:
    seen: list[list[ModelMessage]] = []
    client = _client(tmp_path)
    BankStore(tmp_path / "bank.db", tmp_path / "bank-assets").patch(SINGLE, retired=True)

    response = _post(client, _calls({"question_id": SINGLE}, seen), _body(_user()))

    assert response.status_code == 200
    assert "已作废" in str(_retries(seen[-1])[0].content)


def test_a_question_that_vanished_is_not_guessed(tmp_path: Path) -> None:
    seen: list[list[ModelMessage]] = []
    client = _client(tmp_path)
    (tmp_path / "bank.db").unlink()
    body = _body(_user(), _tool_message("c1", {"question_id": SINGLE}, {"choice": 0}))

    response = _post(client, _answering(seen), body)

    assert response.status_code == 200
    assert "现在取不到" in str(_returns(seen[-1])[0].content)
