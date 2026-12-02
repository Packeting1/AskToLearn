import sqlite3
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import cast

import pytest
from fastapi.testclient import TestClient

from asktolearn.app import create_app
from asktolearn.config import Settings
from asktolearn.runtime import Services
from asktolearn.services.learning import (
    MAX_MISTAKES,
    LearningStore,
    QuizSnapshot,
    TextMistake,
)

T0 = datetime(2026, 3, 1, 8, 0, tzinfo=UTC)


def _snapshot(choice: int = 0) -> QuizSnapshot:
    return QuizSnapshot("1+1 等于几？", ["1", "2", "3"], 1, choice, "加法")


def _store(tmp_path: Path) -> LearningStore:
    return LearningStore(tmp_path / "memory.db")


def test_a_snapshot_answer_is_recorded_with_the_question(tmp_path: Path) -> None:
    store = _store(tmp_path)

    store.record_quiz("c1", " 加法  运算 ", False, at=T0, snapshot=_snapshot())

    (mistake,) = store.mistakes(10)
    assert (mistake.id, mistake.concept) == ("c1", "加法 运算")
    assert (mistake.question, mistake.options) == ("1+1 等于几？", ["1", "2", "3"])
    assert (mistake.answer, mistake.choice, mistake.explanation) == (1, 0, "加法")
    assert (mistake.at, mistake.resolved_at) == ("2026-03-01T08:00:00+00:00", None)
    assert store.open_mistakes() == 1


def test_correct_answers_and_answers_without_a_question_leave_no_mistake(tmp_path: Path) -> None:
    store = _store(tmp_path)

    store.record_quiz("c1", "加法", True, at=T0, snapshot=_snapshot())
    store.record_quiz("c2", "加法", False, at=T0)

    assert store.mistakes(10) == []


def test_resending_the_same_call_keeps_one_mistake_even_after_it_was_deleted(
    tmp_path: Path,
) -> None:
    store = _store(tmp_path)
    assert store.record_quiz("c1", "加法", False, at=T0, snapshot=_snapshot()) is True

    assert store.record_quiz("c1", "加法", False, at=T0, snapshot=_snapshot()) is False
    assert len(store.mistakes(10)) == 1
    assert store.delete_mistake("c1") is True
    assert store.record_quiz("c1", "加法", False, at=T0, snapshot=_snapshot()) is False
    assert store.mistakes(10) == []
    assert store.stats().attempts == 1


def test_a_rejected_concept_name_leaves_no_mistake(tmp_path: Path) -> None:
    store = _store(tmp_path)

    with pytest.raises(ValueError, match="不能为空"):
        store.record_quiz("c1", " ", False, snapshot=_snapshot())

    assert store.mistakes(10) == []


def test_open_mistakes_come_first_and_the_newest_first_within_each_group(tmp_path: Path) -> None:
    store = _store(tmp_path)
    for index in range(4):
        store.record_quiz(
            f"c{index}", "加法", False, at=T0 + timedelta(hours=index), snapshot=_snapshot()
        )
    assert store.answer_mistake("c3", 1) is True  # 最新的一道被攻克

    assert [m.id for m in store.mistakes(10)] == ["c2", "c1", "c0", "c3"]
    assert [m.id for m in store.mistakes(2)] == ["c2", "c1"]
    assert store.open_mistakes() == 3


def test_only_the_latest_mistakes_are_kept(tmp_path: Path) -> None:
    store = _store(tmp_path)
    with sqlite3.connect(tmp_path / "memory.db") as connection:
        store.record_quiz("seed", "加法", True)  # 先建好表
        connection.executemany(
            "INSERT INTO mistakes VALUES (?, '加法', 'q', '[]', 0, 1, 'e', ?, NULL)",
            [(f"old-{index}", "2026-01-01T00:00:00+00:00") for index in range(MAX_MISTAKES)],
        )

    store.record_quiz("new", "加法", False, at=T0, snapshot=_snapshot())

    with sqlite3.connect(tmp_path / "memory.db") as connection:
        ids = {row[0] for row in connection.execute("SELECT tool_call_id FROM mistakes")}
    assert len(ids) == MAX_MISTAKES
    assert "new" in ids and "old-0" not in ids and "old-1" in ids


def test_redoing_correctly_resolves_it_and_counts_as_a_new_answer(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.record_quiz("c1", "加法", False, at=T0, snapshot=_snapshot())
    day_later = T0 + timedelta(days=1)

    assert store.answer_mistake("c1", 1, elapsed_ms=4000, at=day_later) is True

    (mistake,) = store.mistakes(10)
    assert mistake.resolved_at == "2026-03-02T08:00:00+00:00"
    assert store.open_mistakes() == 0
    (concept,) = store.recent(10)
    assert (concept.attempts, concept.correct, concept.streak) == (2, 1, 1)
    assert concept.last_at == "2026-03-02T08:00:00+00:00"


def test_redoing_wrongly_keeps_it_open_but_still_counts_as_an_answer(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.record_quiz("c1", "加法", False, at=T0, snapshot=_snapshot())

    assert store.answer_mistake("c1", 2, at=T0 + timedelta(days=1)) is False

    assert store.open_mistakes() == 1
    (concept,) = store.recent(10)
    assert (concept.attempts, concept.correct, concept.streak) == (2, 0, 0)


def test_redoing_the_same_mistake_twice_counts_twice_and_keeps_the_first_resolution(
    tmp_path: Path,
) -> None:
    store = _store(tmp_path)
    store.record_quiz("c1", "加法", False, at=T0, snapshot=_snapshot())

    store.answer_mistake("c1", 1, at=T0 + timedelta(days=1))
    store.answer_mistake("c1", 1, at=T0 + timedelta(days=5))

    assert store.mistakes(10)[0].resolved_at == "2026-03-02T08:00:00+00:00"
    assert store.stats().attempts == 3


def test_redoing_a_missing_mistake_or_an_invalid_choice_changes_nothing(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.record_quiz("c1", "加法", False, at=T0, snapshot=_snapshot())

    assert store.answer_mistake("nope", 1) is None
    for choice in (-1, 3):
        with pytest.raises(ValueError, match="选项"):
            store.answer_mistake("c1", choice)

    assert store.open_mistakes() == 1
    assert store.stats().attempts == 1


def test_deleting_a_mistake_is_reported(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.record_quiz("c1", "加法", False, at=T0, snapshot=_snapshot())

    assert store.delete_mistake("c1") is True
    assert store.delete_mistake("c1") is False


# ---- 接口 ----


def _client(tmp_path: Path, **overrides: object) -> TestClient:
    settings = Settings(memory_enabled=True, memory_path=tmp_path / "memory.db", **overrides)  # type: ignore[arg-type]
    return TestClient(create_app(settings))


def _learning(client: TestClient) -> LearningStore:
    services = cast(Services, client.app.state.services)  # type: ignore[attr-defined]
    assert services.learning is not None
    return services.learning


def test_mistake_endpoints_require_the_token_and_say_501_when_memory_is_off(
    tmp_path: Path,
) -> None:
    secured = _client(tmp_path, access_token="secret")
    assert secured.get("/learning/mistakes").status_code == 401
    assert secured.post("/learning/mistakes/c1/answer", json={"choice": 0}).status_code == 401
    assert secured.delete("/learning/mistakes/c1").status_code == 401

    off = TestClient(create_app(Settings(memory_path=tmp_path / "memory.db")))
    assert off.get("/learning/mistakes").status_code == 501
    assert off.post("/learning/mistakes/c1/answer", json={"choice": 0}).status_code == 501
    assert off.delete("/learning/mistakes/c1").status_code == 501


def test_the_mistake_list_has_the_contract_shape(tmp_path: Path) -> None:
    client = _client(tmp_path)
    assert client.get("/learning/mistakes").json() == {"mistakes": [], "open_total": 0}
    _learning(client).record_quiz("c1", "加法", False, at=T0, snapshot=_snapshot())

    body = client.get("/learning/mistakes").json()

    assert body["open_total"] == 1
    assert body["mistakes"] == [
        {
            "id": "c1",
            "concept": "加法",
            "question": "1+1 等于几？",
            "options": ["1", "2", "3"],
            "answer": 1,
            "choice": 0,
            "explanation": "加法",
            "at": "2026-03-01T08:00:00+00:00",
            "resolved_at": None,
            "question_id": None,
        }
    ]


def test_the_mistake_list_is_capped_at_two_hundred_but_open_total_is_real(tmp_path: Path) -> None:
    client = _client(tmp_path)
    for index in range(205):
        _learning(client).record_quiz(f"c{index}", "加法", False, at=T0, snapshot=_snapshot())

    body = client.get("/learning/mistakes").json()

    assert len(body["mistakes"]) == 200
    assert body["open_total"] == 205


def test_redoing_a_mistake_through_the_api(tmp_path: Path) -> None:
    client = _client(tmp_path)
    _learning(client).record_quiz("c1", "加法", False, at=T0, snapshot=_snapshot())

    wrong = client.post("/learning/mistakes/c1/answer", json={"choice": 2})
    right = client.post("/learning/mistakes/c1/answer", json={"choice": 1, "elapsed_ms": 3000})

    assert (wrong.status_code, wrong.json()) == (200, {"correct": False})
    assert (right.status_code, right.json()) == (200, {"correct": True})
    body = client.get("/learning/mistakes").json()
    assert body["open_total"] == 0 and body["mistakes"][0]["resolved_at"]
    assert client.get("/learning").json()["stats"]["attempts"] == 3


def test_bad_redo_requests_are_refused(tmp_path: Path) -> None:
    client = _client(tmp_path)
    _learning(client).record_quiz("c1", "加法", False, at=T0, snapshot=_snapshot())

    assert client.post("/learning/mistakes/nope/answer", json={"choice": 0}).status_code == 404
    assert client.post("/learning/mistakes/c1/answer", json={"choice": 3}).status_code == 422
    assert client.post("/learning/mistakes/c1/answer", json={"choice": -1}).status_code == 422
    assert client.post("/learning/mistakes/c1/answer", json={}).status_code == 422
    body = {"choice": 0, "elapsed_ms": -1}
    assert client.post("/learning/mistakes/c1/answer", json=body).status_code == 422
    assert client.get("/learning").json()["stats"]["attempts"] == 1


def test_a_mistake_can_be_deleted(tmp_path: Path) -> None:
    client = _client(tmp_path)
    _learning(client).record_quiz("c1", "加法", False, at=T0, snapshot=_snapshot())

    assert client.delete("/learning/mistakes/c1").status_code == 204
    assert client.delete("/learning/mistakes/c1").status_code == 404
    assert client.get("/learning/mistakes").json()["mistakes"] == []


def _text_mistake() -> TextMistake:
    return TextMistake("证明 lim sin x / x = 1", "用夹逼定理", "我的证明", "缺结论")


def test_a_chat_mistake_has_no_question_id(tmp_path: Path) -> None:
    client = _client(tmp_path)
    _learning(client).record_quiz("c1", "加法", False, at=T0, snapshot=_snapshot())
    _learning(client).record_quiz("grade:a1", "极限", False, at=T0, text_mistake=_text_mistake())

    # 聊天里自编的题、题库查不到的作答都只给 null，不影响其他字段。
    assert [
        item["question_id"] for item in client.get("/learning/mistakes").json()["mistakes"]
    ] == [
        None,
        None,
    ]


def test_a_mistake_still_lists_when_the_bank_is_missing(tmp_path: Path) -> None:
    client = _client(tmp_path, bank_path=tmp_path / "no-bank.db")
    _learning(client).record_quiz("grade:a1", "极限", False, at=T0, text_mistake=_text_mistake())

    response = client.get("/learning/mistakes")

    assert response.status_code == 200
    (item,) = response.json()["mistakes"]
    assert item["question_id"] is None
    assert item["concept"] == "极限"


def test_an_exam_mistake_carries_the_question_id(tmp_path: Path) -> None:
    client = _client(tmp_path)
    _learning(client).record_quiz(
        "exam:exam1:math2-2020-4", "定积分", False, at=T0, text_mistake=_text_mistake()
    )

    (item,) = client.get("/learning/mistakes").json()["mistakes"]

    # 考试的 tool_call_id 本身就带着题目 id，不用查库。
    assert item["question_id"] == "math2-2020-4"
