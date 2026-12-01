"""学习分析用的 30 天数据：按学生时区分天、补零、连续天数、薄弱与最慢。"""

from datetime import UTC, datetime, timedelta
from pathlib import Path

from fastapi.testclient import TestClient

from asktolearn.app import create_app
from asktolearn.config import Settings
from asktolearn.services.learning import INSIGHT_DAYS, Insights, LearningStore, QuizSnapshot

NOW = datetime(2026, 3, 10, 12, 0, tzinfo=UTC)


def _store(tmp_path: Path) -> LearningStore:
    return LearningStore(tmp_path / "memory.db")


def _wrong() -> QuizSnapshot:
    return QuizSnapshot("题", ["甲", "乙"], 0, 1, "解析")


def _day(insights: Insights, name: str) -> tuple[int, int]:
    return next((day.attempts, day.correct) for day in insights.days if day.date == name)


def _client(tmp_path: Path, **overrides: object) -> TestClient:
    settings = Settings(
        memory_enabled=True,
        memory_path=tmp_path / "memory.db",
        **overrides,  # type: ignore[arg-type]
    )
    return TestClient(create_app(settings), "http://localhost")


# ---- 分天 ----


def test_a_day_is_counted_in_the_students_timezone(tmp_path: Path) -> None:
    store = _store(tmp_path)
    # UTC 的 3 月 2 日 16:30，在东八区已经是 3 月 3 日 0:30
    store.record_quiz("c1", "极限", True, at=datetime(2026, 3, 2, 16, 30, tzinfo=UTC))

    east = store.insights(480, NOW)
    utc = store.insights(0, NOW)

    assert _day(east, "2026-03-03") == (1, 1)
    assert _day(east, "2026-03-02") == (0, 0)
    assert _day(utc, "2026-03-02") == (1, 1)
    assert _day(utc, "2026-03-03") == (0, 0)


def test_thirty_days_are_filled_in_ascending_order(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.record_quiz("c1", "极限", True, at=datetime(2026, 3, 8, 12, tzinfo=UTC))

    insights = store.insights(480, NOW)

    assert len(insights.days) == INSIGHT_DAYS
    assert insights.days[0].date == "2026-02-09"
    assert insights.days[-1].date == "2026-03-10"
    assert [day.date for day in insights.days] == sorted(day.date for day in insights.days)
    assert _day(insights, "2026-03-08") == (1, 1)
    assert insights.attempts_30d == 1 and insights.correct_30d == 1 and insights.active_days == 1


def test_answers_older_than_the_window_do_not_count(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.record_quiz("old", "极限", True, at=NOW - timedelta(days=INSIGHT_DAYS))
    store.record_quiz("new", "极限", False, at=NOW - timedelta(days=1))

    insights = store.insights(0, NOW)

    assert (insights.attempts_30d, insights.correct_30d) == (1, 0)
    assert store.stats().attempts == 2  # 累计里还是两次


def test_the_streak_counts_from_yesterday_when_today_is_empty(tmp_path: Path) -> None:
    store = _store(tmp_path)
    for offset in (1, 2, 3):
        store.record_quiz(f"c{offset}", "极限", True, at=NOW - timedelta(days=offset))

    insights = store.insights(0, NOW)

    assert insights.streak_days == 3
    assert insights.active_days == 3


def test_the_streak_includes_today_and_stops_at_a_gap(tmp_path: Path) -> None:
    store = _store(tmp_path)
    for offset in (0, 1, 3):
        store.record_quiz(f"c{offset}", "极限", True, at=NOW - timedelta(days=offset))

    insights = store.insights(0, NOW)

    assert insights.streak_days == 2
    assert insights.active_days == 3


def test_an_empty_history_has_no_streak(tmp_path: Path) -> None:
    insights = _store(tmp_path).insights(0, NOW)

    assert (insights.active_days, insights.streak_days) == (0, 0)
    assert insights.avg_elapsed_ms is None
    assert (insights.mistakes_open, insights.mistakes_total) == (0, 0)


# ---- 薄弱与最慢 ----


def test_the_weakest_need_two_answers_and_come_lowest_rate_first(tmp_path: Path) -> None:
    store = _store(tmp_path)
    # 全错 2 次、一半 2 次、对了 3 次里错 1 次；只答一次的不算
    store.record_quiz("a1", "数列", False, at=NOW)
    store.record_quiz("a2", "数列", False, at=NOW)
    store.record_quiz("b1", "级数", True, at=NOW)
    store.record_quiz("b2", "级数", False, at=NOW)
    store.record_quiz("c1", "矩阵", True, at=NOW)
    store.record_quiz("c2", "矩阵", True, at=NOW)
    store.record_quiz("c3", "矩阵", False, at=NOW)
    store.record_quiz("d1", "向量", True, at=NOW)

    weakest = store.insights(0, NOW).weakest

    assert [(item.concept, item.correct, item.attempts) for item in weakest] == [
        ("数列", 0, 2),
        ("级数", 1, 2),
        ("矩阵", 2, 3),
    ]


def test_the_weakest_list_is_capped(tmp_path: Path) -> None:
    store = _store(tmp_path)
    for index in range(7):
        for attempt in range(2):
            store.record_quiz(f"c{index}-{attempt}", f"点{index}", attempt == 0, at=NOW)

    assert len(store.insights(0, NOW).weakest) == 5


def test_the_slowest_need_two_timed_answers_and_come_slowest_first(tmp_path: Path) -> None:
    store = _store(tmp_path)
    for index, elapsed in enumerate((30_000, 50_000)):
        store.record_quiz(f"a{index}", "数列", True, elapsed_ms=elapsed, at=NOW)
    for index, elapsed in enumerate((90_000, 110_000)):
        store.record_quiz(f"b{index}", "级数", True, elapsed_ms=elapsed, at=NOW)
    store.record_quiz("c1", "矩阵", True, elapsed_ms=500_000, at=NOW)  # 只有一次
    store.record_quiz("d1", "向量", True, at=NOW)  # 没有用时
    store.record_quiz("d2", "向量", True, at=NOW)

    slowest = store.insights(0, NOW).slowest

    assert [(item.concept, item.attempts, item.avg_elapsed_ms) for item in slowest] == [
        ("级数", 2, 100_000),
        ("数列", 2, 40_000),
    ]


def test_the_average_time_skips_answers_without_a_clock(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.record_quiz("c1", "极限", True, elapsed_ms=10_000, at=NOW)
    store.record_quiz("c2", "极限", True, elapsed_ms=20_000, at=NOW)
    store.record_quiz("c3", "极限", True, at=NOW)

    assert store.insights(0, NOW).avg_elapsed_ms == 15_000


def test_mistakes_are_counted_open_and_total(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.record_quiz("c1", "极限", False, at=NOW, snapshot=_wrong())
    store.record_quiz("c2", "导数", False, at=NOW, snapshot=_wrong())
    store.answer_mistake("c1", 0, at=NOW)

    insights = store.insights(0, NOW)

    assert (insights.mistakes_open, insights.mistakes_total) == (1, 2)


# ---- 接口 ----


def test_the_insights_endpoint_returns_the_same_numbers(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.record_quiz("c1", "极限", True, elapsed_ms=4000, at=datetime.now(UTC))

    body = _client(tmp_path).get("/learning/insights?tz=480").json()

    assert len(body["days"]) == INSIGHT_DAYS
    assert body["attempts_30d"] == 1
    assert body["avg_elapsed_ms"] == 4000
    assert body["days"][-1]["attempts"] == 1
    assert body["weakest"] == []


def test_the_insights_endpoint_checks_the_timezone_and_the_token(tmp_path: Path) -> None:
    client = _client(tmp_path, access_token="secret")

    assert client.get("/learning/insights").status_code == 401
    assert (
        client.get(
            "/learning/insights?tz=1000", headers={"Authorization": "Bearer secret"}
        ).status_code
        == 422
    )
    assert (
        client.get("/learning/insights", headers={"Authorization": "Bearer secret"}).status_code
        == 200
    )


def test_insights_say_501_when_memory_is_off() -> None:
    assert TestClient(create_app(Settings())).get("/learning/insights").status_code == 501
