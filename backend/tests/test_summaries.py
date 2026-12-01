import sqlite3
import time
from pathlib import Path

import pytest

from asktolearn.services.summaries import StoredSummary, SummaryStore


def _summary(text: str = "摘要", covered: int = 4) -> StoredSummary:
    return StoredSummary(covered=covered, fingerprint="abcd", text=text)


def test_a_summary_is_saved_per_chat_and_replaced_on_update(tmp_path: Path) -> None:
    store = SummaryStore(tmp_path / "s.db")
    assert store.get("a") is None

    store.put("a", _summary("第一版", covered=2))
    store.put("b", _summary("别的对话"))
    store.put("a", _summary("第二版", covered=6))

    assert store.get("a") == _summary("第二版", covered=6)
    assert store.get("b") == _summary("别的对话")


def test_a_second_store_on_the_same_file_sees_the_summary(tmp_path: Path) -> None:
    SummaryStore(tmp_path / "s.db").put("a", _summary())

    assert SummaryStore(tmp_path / "s.db").get("a") == _summary()


def test_stale_summaries_are_dropped_on_the_next_save(tmp_path: Path) -> None:
    path = tmp_path / "s.db"
    store = SummaryStore(path, ttl_seconds=3600)
    store.put("fresh", _summary())
    store.put("stale", _summary())
    with sqlite3.connect(path) as connection:
        connection.execute(
            "UPDATE summaries SET updated_at = ? WHERE chat_id = 'stale'", (time.time() - 7200,)
        )

    store.put("another", _summary())

    assert store.get("stale") is None
    assert store.get("fresh") is not None
    assert store.get("another") is not None


def test_only_the_most_recent_summaries_are_kept(tmp_path: Path) -> None:
    store = SummaryStore(tmp_path / "s.db", max_rows=2)

    for chat_id in ("a", "b", "c"):
        store.put(chat_id, _summary(chat_id))
        time.sleep(0.01)  # updated_at 要有先后

    assert [store.get(chat_id) is not None for chat_id in ("a", "b", "c")] == [False, True, True]


def test_a_broken_file_reads_as_empty_and_does_not_raise(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    broken = tmp_path / "taken"
    broken.mkdir()  # 路径是个目录，SQLite 打不开
    store = SummaryStore(broken)

    assert store.get("a") is None
    store.put("a", _summary())

    assert "摘要" in caplog.text
