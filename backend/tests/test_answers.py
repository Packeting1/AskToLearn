"""作答记录：题目快照列、老库迁移，以及 /learning/answers 的筛选和翻页。"""

import sqlite3
from datetime import UTC, datetime, timedelta
from pathlib import Path

from fastapi.testclient import TestClient

from asktolearn.app import create_app
from asktolearn.config import Settings
from asktolearn.services.learning import LearningStore, QuizSnapshot

T0 = datetime(2026, 3, 1, 8, 0, tzinfo=UTC)


def _snapshot(choice: int = 0) -> QuizSnapshot:
    return QuizSnapshot("1+1 等于几？", ["1", "2", "3"], 1, choice, "加法")


def _store(tmp_path: Path) -> LearningStore:
    return LearningStore(tmp_path / "memory.db")


def _client(tmp_path: Path, **overrides: object) -> TestClient:
    settings = Settings(
        memory_enabled=True,
        memory_path=tmp_path / "memory.db",
        **overrides,  # type: ignore[arg-type]
    )
    return TestClient(create_app(settings), "http://localhost")


# ---- 快照 ----


def test_a_right_and_a_wrong_answer_both_keep_the_question(tmp_path: Path) -> None:
    store = _store(tmp_path)

    store.record_quiz("c1", "加法", True, elapsed_ms=3000, at=T0, snapshot=_snapshot(1))
    store.record_quiz("c2", "加法", False, elapsed_ms=9000, at=T0, snapshot=_snapshot(0))

    items, total = store.answers()
    assert total == 2
    wrong, right = items
    assert (wrong.id, wrong.correct, wrong.choice, wrong.elapsed_ms) == ("c2", False, 0, 9000)
    assert (wrong.question, wrong.options, wrong.answer, wrong.explanation) == (
        "1+1 等于几？",
        ["1", "2", "3"],
        1,
        "加法",
    )
    assert (right.correct, right.choice) == (True, 1)


def test_resending_the_same_call_keeps_the_first_snapshot(tmp_path: Path) -> None:
    store = _store(tmp_path)
    assert store.record_quiz("c1", "加法", True, at=T0, snapshot=_snapshot(1)) is True

    later = QuizSnapshot("换了一道题", ["甲", "乙"], 0, 0, "解析")
    assert store.record_quiz("c1", "加法", True, at=T0 + timedelta(days=1), snapshot=later) is False

    (item,) = store.answers()[0]
    assert item.question == "1+1 等于几？"


def test_an_answer_without_a_snapshot_still_counts(tmp_path: Path) -> None:
    store = _store(tmp_path)

    store.record_quiz("c1", "加法", True, at=T0)

    (item,) = store.answers()[0]
    assert item.question is None and item.options is None
    assert (item.answer, item.choice, item.explanation) == (None, None, None)


def test_an_old_database_gets_the_snapshot_columns_and_keeps_its_rows(tmp_path: Path) -> None:
    path = tmp_path / "memory.db"
    with sqlite3.connect(path) as connection:
        connection.execute(
            "CREATE TABLE quiz_results (tool_call_id TEXT PRIMARY KEY, concept TEXT NOT NULL,"
            " correct INTEGER NOT NULL, elapsed_ms INTEGER, at TEXT NOT NULL)"
        )
        connection.execute(
            "INSERT INTO quiz_results VALUES ('old', 'box0', 1, NULL, '2026-03-01T08:00:00+00:00')"
        )

    store = LearningStore(path)

    items, total = store.answers()
    assert total == 1
    (item,) = items
    assert (item.id, item.concept, item.correct) == ("old", "box0", True)
    assert item.question is None and item.options is None and item.choice is None
    # 再开一次不会重复加列，新的作答也能带快照
    again = LearningStore(path)
    assert again.record_quiz("new", "box0", False, at=T0, snapshot=_snapshot()) is True
    assert again.answers()[1] == 2


def test_the_migration_runs_on_the_app_startup_path(tmp_path: Path) -> None:
    path = tmp_path / "memory.db"
    with sqlite3.connect(path) as connection:
        connection.execute(
            "CREATE TABLE quiz_results (tool_call_id TEXT PRIMARY KEY, concept TEXT NOT NULL,"
            " correct INTEGER NOT NULL, elapsed_ms INTEGER, at TEXT NOT NULL)"
        )
        connection.execute(
            "INSERT INTO quiz_results VALUES ('old', '极限', 0, 4200, '2026-03-01T08:00:00+00:00')"
        )

    body = _client(tmp_path).get("/learning/answers").json()

    assert body["total"] == 1
    assert body["items"][0] == {
        "id": "old",
        "concept": "极限",
        "correct": False,
        "elapsed_ms": 4200,
        "at": "2026-03-01T08:00:00+00:00",
        "question": None,
        "options": None,
        "answer": None,
        "choice": None,
        "explanation": None,
    }


# ---- 接口 ----


def test_answers_come_newest_first_with_the_display_name(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.record_quiz("c1", "洛必达法则", True, at=T0, snapshot=_snapshot(1))
    store.record_quiz("c2", "洛必达法则", False, at=T0 + timedelta(hours=1), snapshot=_snapshot(0))

    body = _client(tmp_path).get("/learning/answers").json()

    assert body["total"] == 2
    assert [item["id"] for item in body["items"]] == ["c2", "c1"]
    assert body["items"][0]["concept"] == "洛必达法则"
    assert body["items"][0]["options"] == ["1", "2", "3"]


def test_answers_can_be_filtered_by_concept_and_verdict(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.record_quiz("c1", "极限", True, at=T0)
    store.record_quiz("c2", "极限", False, at=T0)
    store.record_quiz("c3", "导数", False, at=T0)

    client = _client(tmp_path)

    assert [i["id"] for i in client.get("/learning/answers?concept=极限").json()["items"]] == [
        "c2",
        "c1",
    ]
    assert [i["id"] for i in client.get("/learning/answers?correct=false").json()["items"]] == [
        "c3",
        "c2",
    ]
    both = client.get("/learning/answers?concept=极限&correct=true").json()
    assert (both["total"], [i["id"] for i in both["items"]]) == (1, ["c1"])


def test_answers_are_paged_with_limit_and_before(tmp_path: Path) -> None:
    store = _store(tmp_path)
    for index in range(3):
        store.record_quiz(f"c{index}", "极限", True, at=T0 + timedelta(hours=index))
    client = _client(tmp_path)

    first = client.get("/learning/answers?limit=2").json()
    assert [i["id"] for i in first["items"]] == ["c2", "c1"]
    assert first["total"] == 3

    second = client.get(
        "/learning/answers", params={"limit": 2, "before": first["items"][-1]["at"]}
    ).json()
    assert [i["id"] for i in second["items"]] == ["c0"]
    assert second["total"] == 3


def test_a_bad_before_or_limit_is_refused(tmp_path: Path) -> None:
    client = _client(tmp_path)

    assert client.get("/learning/answers?before=昨天").status_code == 422
    assert client.get("/learning/answers?limit=0").status_code == 422
    assert client.get("/learning/answers?limit=101").status_code == 422


def test_a_redo_is_recorded_with_the_question_it_redid(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.record_quiz("c1", "加法", False, at=T0, snapshot=_snapshot(0))

    store.answer_mistake("c1", 1, elapsed_ms=2000, at=T0 + timedelta(days=1))

    redo = next(item for item in store.answers()[0] if item.id.startswith("redo-"))
    assert redo.correct is True
    assert (redo.question, redo.answer, redo.choice) == ("1+1 等于几？", 1, 1)
    # 重做答对不算新的错题
    assert store.open_mistakes() == 0


def test_the_answers_endpoint_needs_the_token_and_memory(tmp_path: Path) -> None:
    assert _client(tmp_path, access_token="secret").get("/learning/answers").status_code == 401
    assert TestClient(create_app(Settings())).get("/learning/answers").status_code == 501
