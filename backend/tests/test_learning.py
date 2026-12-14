import math
import sqlite3
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import cast

import pytest
from fastapi.testclient import TestClient

from asktolearn.app import create_app
from asktolearn.config import Settings
from asktolearn.runtime import Services
from asktolearn.services import fsrs
from asktolearn.services.learning import (
    MAX_CONCEPT_CHARS,
    MAX_PROFILE_CHARS,
    MAX_QUIZ_RESULTS,
    PROFILE_KEYS,
    SLOW_MS,
    LearningStore,
    build_learning_instructions,
    normalize_concept,
    parse_date,
)

T0 = datetime(2026, 3, 1, 8, 0, tzinfo=UTC)


def _store(tmp_path: Path) -> LearningStore:
    return LearningStore(tmp_path / "memory.db")


class _Quiz:
    """给每次作答一个新的 tool_call_id。"""

    def __init__(self, store: LearningStore) -> None:
        self.store = store
        self.count = 0

    def __call__(
        self,
        concept: str,
        correct: bool,
        elapsed_ms: int | None = None,
        at: datetime = T0,
    ) -> None:
        self.count += 1
        assert self.store.record_quiz(f"call-{self.count}", concept, correct, elapsed_ms, at)


def _only(store: LearningStore, name: str = "极限"):
    (concept,) = [c for c in store.recent(50) if c.name == name]
    return concept


# ---- 掌握度 ----


def _iso(moment: datetime) -> str:
    return moment.isoformat(timespec="seconds")


def test_the_first_answer_sets_the_stability_and_schedules_the_review(tmp_path: Path) -> None:
    store = _store(tmp_path)

    _Quiz(store)("极限", True)

    concept = _only(store)
    assert (concept.attempts, concept.correct, concept.streak) == (1, 1, 1)
    assert concept.stability == fsrs.WEIGHTS[2]
    assert concept.due_at == _iso(T0 + timedelta(days=3))
    assert concept.last_at == _iso(T0)


def test_a_wrong_answer_lowers_the_stability_and_resets_the_streak(tmp_path: Path) -> None:
    store = _store(tmp_path)
    quiz = _Quiz(store)
    quiz("极限", True)
    quiz("极限", True, at=T0 + timedelta(days=3))
    before = _only(store).stability

    quiz("极限", False, at=T0 + timedelta(days=9))

    concept = _only(store)
    assert (concept.attempts, concept.correct, concept.streak) == (3, 2, 0)
    assert concept.stability < before
    interval = fsrs.interval_days(concept.stability)
    assert concept.due_at == _iso(T0 + timedelta(days=9 + interval))


def test_a_slow_correct_answer_counts_but_is_rated_hard(tmp_path: Path) -> None:
    store = _store(tmp_path)
    quiz = _Quiz(store)

    quiz("慢", True, elapsed_ms=SLOW_MS + 1)
    quiz("刚好", True, elapsed_ms=SLOW_MS)  # 刚好 90 秒不算慢

    slow, on_time = _only(store, "慢"), _only(store, "刚好")
    assert (slow.correct, slow.streak) == (1, 1)
    assert slow.stability == fsrs.WEIGHTS[1]
    assert on_time.stability == fsrs.WEIGHTS[2]


def test_two_answers_on_the_same_day_use_the_short_term_update(tmp_path: Path) -> None:
    store = _store(tmp_path)
    quiz = _Quiz(store)
    quiz("极限", True)

    quiz("极限", True, at=T0 + timedelta(hours=3))

    expected = fsrs.WEIGHTS[2] * math.exp(fsrs.WEIGHTS[17] * fsrs.WEIGHTS[18])
    assert _only(store).stability == pytest.approx(expected)


def test_retrievability_falls_to_ninety_percent_at_the_due_time(tmp_path: Path) -> None:
    store = _store(tmp_path)
    _Quiz(store)("极限", True)
    stability = fsrs.WEIGHTS[2]

    (now,) = store.recent(10, now=T0)
    assert now.retrievability == 1
    (later,) = store.recent(10, now=T0 + timedelta(days=stability))
    assert later.retrievability == pytest.approx(0.9, abs=1e-4)
    (earlier,) = store.recent(10, now=T0 - timedelta(days=1))
    assert earlier.retrievability == 1


def test_a_leitner_database_is_migrated_and_keeps_its_data(tmp_path: Path) -> None:
    path = tmp_path / "memory.db"
    with sqlite3.connect(path) as connection:
        connection.execute(
            "CREATE TABLE concepts (name TEXT PRIMARY KEY, display TEXT NOT NULL,"
            " attempts INTEGER NOT NULL, correct INTEGER NOT NULL, streak INTEGER NOT NULL,"
            " box INTEGER NOT NULL, last_at TEXT NOT NULL, due_at TEXT NOT NULL)"
        )
        connection.execute(
            "CREATE TABLE quiz_results (tool_call_id TEXT PRIMARY KEY, concept TEXT NOT NULL,"
            " correct INTEGER NOT NULL, elapsed_ms INTEGER, at TEXT NOT NULL)"
        )
        connection.execute("INSERT INTO quiz_results VALUES ('old-call', 'box0', 1, NULL, 'x')")
        for box in range(7):
            connection.execute(
                "INSERT INTO concepts VALUES (?, ?, 5, 4, 2, ?, ?, ?)",
                (f"box{box}", f"Box{box}", box, _iso(T0), _iso(T0 + timedelta(days=box))),
            )
    store = LearningStore(path)

    migrated = {c.name: c for c in store.recent(10)}

    assert [migrated[f"box{box}"].stability for box in range(7)] == [
        fsrs.MIN_STABILITY,
        1,
        2,
        4,
        7,
        15,
        30,
    ]
    assert migrated["box3"].due_at == _iso(T0 + timedelta(days=3))
    assert (migrated["box3"].display, migrated["box3"].attempts) == ("Box3", 5)
    assert (migrated["box3"].correct, migrated["box3"].streak) == (4, 2)
    # 再开一次不会重复迁移或丢数据，旧的作答记录仍然挡住重发
    again = LearningStore(path)
    assert [c.name for c in again.recent(10)].count("box3") == 1
    assert again.record_quiz("old-call", "box0", True) is False
    assert again.record_quiz("new-call", "box3", True, at=T0 + timedelta(days=4)) is True
    assert [c for c in again.recent(10) if c.name == "box3"][0].attempts == 6


def test_recording_the_same_call_again_changes_nothing(tmp_path: Path) -> None:
    store = _store(tmp_path)
    assert store.record_quiz("call-1", "极限", True, at=T0) is True

    assert store.record_quiz("call-1", "极限", False, at=T0 + timedelta(days=3)) is False
    assert store.record_quiz("call-1", "导数", True, at=T0) is False

    concept = _only(store)
    assert (concept.attempts, concept.correct) == (1, 1)
    assert [c.name for c in store.recent(10)] == ["极限"]


def test_the_same_call_recorded_from_many_threads_counts_once(tmp_path: Path) -> None:
    store = _store(tmp_path)
    workers = 16
    barrier = threading.Barrier(workers)

    def record() -> bool:
        barrier.wait()
        return store.record_quiz("call-1", "极限", True, at=T0)

    with ThreadPoolExecutor(workers) as pool:
        results = [future.result() for future in [pool.submit(record) for _ in range(workers)]]

    assert results.count(True) == 1
    assert _only(store).attempts == 1


def test_different_calls_from_many_threads_all_count(tmp_path: Path) -> None:
    store = _store(tmp_path)

    with ThreadPoolExecutor(8) as pool:
        futures = [
            pool.submit(store.record_quiz, f"call-{index}", "极限", True, None, T0)
            for index in range(40)
        ]
        assert all(future.result() for future in futures)

    assert _only(store).attempts == 40


def test_old_quiz_results_are_trimmed_but_the_concept_stays(tmp_path: Path) -> None:
    store = _store(tmp_path)
    for index in range(MAX_QUIZ_RESULTS + 5):
        store.record_quiz(f"call-{index}", "极限", True, at=T0)

    with sqlite3.connect(tmp_path / "memory.db") as connection:
        (count,) = connection.execute("SELECT COUNT(*) FROM quiz_results").fetchone()
    assert count == MAX_QUIZ_RESULTS
    assert _only(store).attempts == MAX_QUIZ_RESULTS + 5


def test_concept_names_are_normalized_and_the_first_spelling_is_kept(tmp_path: Path) -> None:
    store = _store(tmp_path)
    quiz = _Quiz(store)

    quiz("  L'Hôpital  Rule ", True)
    quiz("l'hôpital rule", True)
    quiz("ＬʼHôpital rule".replace("ʼ", "'"), True)  # 全角字母

    (concept,) = store.recent(10)
    assert concept.name == "l'hôpital rule"
    assert concept.display == "L'Hôpital Rule"
    assert concept.attempts == 3
    assert normalize_concept("洛必达  法则") == "洛必达 法则"


def test_empty_and_overlong_concept_names_are_rejected(tmp_path: Path) -> None:
    store = _store(tmp_path)

    with pytest.raises(ValueError, match="不能为空"):
        store.record_quiz("call-1", " \n ", True)
    with pytest.raises(ValueError, match=str(MAX_CONCEPT_CHARS)):
        store.record_quiz("call-2", "知" * (MAX_CONCEPT_CHARS + 1), True)
    assert store.recent(10) == []
    # 被拒绝的作答没有占用 tool_call_id
    assert store.record_quiz("call-1", "极限", True) is True


def test_due_lists_overdue_concepts_oldest_first(tmp_path: Path) -> None:
    store = _store(tmp_path)
    quiz = _Quiz(store)
    quiz("甲", True, at=T0)  # 第一次答对隔 3 天：到期 T0 + 3 天
    quiz("乙", True, at=T0 - timedelta(days=5))  # 到期 T0 - 2 天
    quiz("丙", True, at=T0 + timedelta(days=10))  # 还没到

    now = T0 + timedelta(days=3)
    assert [c.name for c in store.due(10, now)] == ["乙", "甲"]
    assert [c.name for c in store.due(1, now)] == ["乙"]
    assert [c.name for c in store.due(10, now - timedelta(seconds=1))] == ["乙"]
    assert store.due_total(now) == 2
    assert store.due_total(now - timedelta(seconds=1)) == 1


def test_weak_concepts_are_the_low_rate_or_just_missed_ones(tmp_path: Path) -> None:
    store = _store(tmp_path)
    quiz = _Quiz(store)

    def answer(name: str, *results: bool) -> None:
        for result in results:
            quiz(name, result)

    answer("只错一次", False)  # 0%，且最近答错
    answer("三错", True, False, False)  # 1/3
    answer("一半", True, False, False, True)  # 2/4，最近一次对
    answer("刚错", True, True, False)  # 2/3，最近答错
    answer("踩线", True, True, False, False, True)  # 3/5 = 0.6，不算低；最近答对
    answer("稳", True, True, True)
    answer("两次一对一错", False, True)  # 1/2，最近答对，attempts>=2

    assert [c.name for c in store.weak(10)] == ["只错一次", "三错", "一半", "两次一对一错", "刚错"]
    assert len(store.weak(2)) == 2


def test_recent_lists_the_latest_first_and_stats_add_up(tmp_path: Path) -> None:
    store = _store(tmp_path)
    assert store.stats().attempts == 0
    quiz = _Quiz(store)
    quiz("甲", True, at=T0)
    quiz("乙", False, at=T0 + timedelta(hours=1))
    quiz("甲", True, at=T0 + timedelta(hours=2))

    assert [c.name for c in store.recent(10)] == ["甲", "乙"]
    assert [c.name for c in store.recent(1)] == ["甲"]
    stats = store.stats()
    assert (stats.attempts, stats.correct, stats.concepts) == (3, 2, 2)


def test_deleting_a_concept_keeps_it_from_coming_back_with_old_history(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.record_quiz("call-1", "极限", True, at=T0)

    assert store.delete_concept(" 极限 ") is True
    assert store.delete_concept("极限") is False
    assert store.recent(10) == []
    # 前端重发的历史里还带着这道题
    assert store.record_quiz("call-1", "极限", True, at=T0) is False
    assert store.recent(10) == []


def test_two_stores_can_share_one_file_with_memory(tmp_path: Path) -> None:
    from asktolearn.services.memory import MemoryStore

    memory = MemoryStore(tmp_path / "memory.db")
    store = _store(tmp_path)

    memory.add_note("目标院校：本校")
    store.record_quiz("call-1", "极限", True, at=T0)
    store.set_profile("goal", "本校计算机")

    assert [note.text for note in memory.list_notes()] == ["目标院校：本校"]
    assert [c.name for c in store.recent(10)] == ["极限"]


# ---- 画像 ----


def test_the_profile_lists_every_key_in_order_and_unknowns_are_none(tmp_path: Path) -> None:
    store = _store(tmp_path)

    assert [item.key for item in store.profile()] == list(PROFILE_KEYS)
    assert all(item.value is None and item.updated_at is None for item in store.profile())

    item = store.set_profile("goal", "  本校 \n 计算机  ")

    assert (item.key, item.label, item.value) == ("goal", "目标院校与专业", "本校 计算机")
    assert item.updated_at
    assert store.profile()[0] == item
    assert store.unknown_profile_keys(3) == ["exam_date", "stage", "subjects"]
    assert store.unknown_profile_keys(99) == [key for key in PROFILE_KEYS if key != "goal"]


def test_setting_a_profile_key_again_replaces_it(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.set_profile("stage", "基础")

    store.set_profile("stage", "强化")

    assert [i.value for i in store.profile() if i.key == "stage"] == ["强化"]


def test_an_empty_value_or_clear_removes_the_key(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.set_profile("stage", "基础")
    store.set_profile("goal", "本校")

    assert store.set_profile("stage", "  ").value is None
    store.clear_profile("goal")
    store.clear_profile("goal")  # 重复清除不报错

    assert all(item.value is None for item in store.profile())


def test_unknown_keys_and_overlong_values_are_rejected(tmp_path: Path) -> None:
    store = _store(tmp_path)

    with pytest.raises(ValueError, match="没有这一项"):
        store.set_profile("mood", "好")
    with pytest.raises(ValueError, match="没有这一项"):
        store.clear_profile("mood")
    with pytest.raises(ValueError, match=str(MAX_PROFILE_CHARS)):
        store.set_profile("goal", "x" * (MAX_PROFILE_CHARS + 1))
    store.set_profile("goal", "x" * MAX_PROFILE_CHARS)


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("2026-12-26", date(2026, 12, 26)),
        ("2026/12/6", date(2026, 12, 6)),
        ("2026.1.5", date(2026, 1, 5)),
        ("2026年12月26日", date(2026, 12, 26)),
        ("2026 年 12 月 26 日上午", date(2026, 12, 26)),
        ("２０２６年１２月２６日", date(2026, 12, 26)),
        ("考试日期 2026-12-26（周六）", date(2026, 12, 26)),
        ("2026-02-30", None),
        ("2026年12月", None),
        ("明年底", None),
    ],
)
def test_exam_dates_in_common_formats_are_parsed(text: str, expected: date | None) -> None:
    assert parse_date(text) == expected


def test_days_left_counts_down_to_the_exam(tmp_path: Path) -> None:
    store = _store(tmp_path)
    now = datetime(2026, 12, 1, 23, 0)
    assert store.days_left(now) is None

    store.set_profile("exam_date", "2026年12月26日")
    assert store.days_left(now) == 25
    assert store.days_left(datetime(2026, 12, 26)) == 0
    assert store.days_left(datetime(2026, 12, 27)) == -1

    store.set_profile("exam_date", "年底")
    assert store.days_left(now) is None


# ---- 提示注入 ----


def test_a_fresh_install_only_asks_the_model_to_get_to_know_the_student(tmp_path: Path) -> None:
    text = build_learning_instructions(_store(tmp_path), T0)

    assert "已知画像" not in text
    assert "还不了解：目标院校与专业、考试时间、当前阶段" in text
    assert "报考科目" not in text  # 只列前 3 项
    assert "薄弱" not in text and "复习" not in text


def test_the_instructions_list_profile_countdown_weak_and_due(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.set_profile("goal", "本校计算机")
    store.set_profile("exam_date", "2026-12-26")
    quiz = _Quiz(store)
    quiz("洛必达法则", True, at=T0 - timedelta(days=10))
    quiz("洛必达法则", False, at=T0 - timedelta(days=10))
    quiz("洛必达法则", False, at=T0 - timedelta(days=10))
    quiz("定积分", True, at=T0 - timedelta(days=10))
    quiz("稳固的点", True, at=datetime(2026, 12, 1, tzinfo=UTC))  # 还没到期

    text = build_learning_instructions(store, datetime(2026, 12, 1))

    assert "- 目标院校与专业：本校计算机" in text
    assert "- 考试时间：2026-12-26（还有 25 天）" in text
    assert "还不了解：当前阶段、报考科目、每天学习时长" in text
    assert "薄弱知识点：洛必达法则（答对 1/作答 3）" in text
    # 薄弱的不在"到期"里重复出现
    assert "到期待复习：定积分" in text and "到期待复习：定积分、" not in text
    assert "稳固的点" not in text


def test_a_passed_exam_date_shows_no_countdown(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.set_profile("exam_date", "2026-12-26")

    text = build_learning_instructions(store, datetime(2027, 1, 5))

    assert "- 考试时间：2026-12-26\n" in text + "\n"
    assert "还有" not in text


def test_the_instructions_stay_small_in_the_worst_case(tmp_path: Path) -> None:
    store = _store(tmp_path)
    for key in PROFILE_KEYS:
        store.set_profile(key, "长" * MAX_PROFILE_CHARS)
    quiz = _Quiz(store)
    for index in range(12):
        quiz(f"{index:02d}" + "知" * (MAX_CONCEPT_CHARS - 2), False, at=T0 - timedelta(days=9))

    text = build_learning_instructions(store, T0)

    assert len(text) < 1200
    assert text.count("答对 0/作答 1") == 5
    assert text.count("长" * 81) == 0


def test_a_broken_database_raises_instead_of_hiding_the_error(tmp_path: Path) -> None:
    path = tmp_path / "memory.db"
    path.write_text("not a database")

    with pytest.raises(sqlite3.DatabaseError):
        build_learning_instructions(LearningStore(path), T0)


# ---- 手动加入复习 ----


def test_adding_a_new_concept_makes_it_due_now_without_any_attempts(tmp_path: Path) -> None:
    store = _store(tmp_path)

    added = store.add_for_review("  极限 ", T0)

    assert (added.name, added.display, added.created) == ("极限", "极限", True)
    concept = _only(store)
    assert (concept.attempts, concept.correct, concept.streak) == (0, 0, 0)
    assert concept.due_at == _iso(T0)
    assert [c.name for c in store.due(10, T0)] == ["极限"]
    # 没做过题，不算刚答错
    assert store.weak(10, T0) == []


def test_adding_an_existing_concept_only_pulls_the_review_forward(tmp_path: Path) -> None:
    store = _store(tmp_path)
    _Quiz(store)("Taylor 公式", True, at=T0)
    before = _only(store, "taylor 公式")
    assert before.due_at > _iso(T0)

    added = store.add_for_review("ＴＡＹＬＯＲ  公式", T0 + timedelta(hours=1))

    assert (added.name, added.display, added.created) == ("taylor 公式", "Taylor 公式", False)
    after = _only(store, "taylor 公式")
    assert after.due_at == _iso(T0 + timedelta(hours=1))
    assert (after.attempts, after.correct, after.streak, after.stability) == (
        before.attempts,
        before.correct,
        before.streak,
        before.stability,
    )


def test_adding_never_pushes_an_earlier_due_time_back(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.record_quiz("c1", "极限", False, at=T0)
    due = _only(store).due_at

    store.add_for_review("极限", T0 + timedelta(days=30))
    assert _only(store).due_at == due

    assert store.add_for_review("极限", T0).created is False
    assert _only(store).due_at == min(due, _iso(T0))


def test_adding_twice_is_idempotent_and_a_deleted_concept_can_be_added_again(
    tmp_path: Path,
) -> None:
    store = _store(tmp_path)

    assert store.add_for_review("极限", T0).created is True
    assert store.add_for_review("极限", T0).created is False
    assert store.stats().concepts == 1

    assert store.delete_concept("极限") is True
    assert store.add_for_review("极限", T0).created is True
    assert store.stats().concepts == 1


def test_an_added_concept_is_scheduled_by_the_next_real_answer(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.add_for_review("极限", T0)

    store.record_quiz("c1", "极限", True, at=T0 + timedelta(days=1))

    concept = _only(store)
    assert (concept.attempts, concept.correct, concept.streak) == (1, 1, 1)
    assert concept.due_at > _iso(T0 + timedelta(days=1))


@pytest.mark.parametrize("name", ["", "   ", "字" * (MAX_CONCEPT_CHARS + 1)])
def test_adding_an_unusable_name_is_rejected(tmp_path: Path, name: str) -> None:
    with pytest.raises(ValueError):
        _store(tmp_path).add_for_review(name, T0)


# ---- 接口 ----


def _client(tmp_path: Path, **overrides: object) -> TestClient:
    settings = Settings(memory_enabled=True, memory_path=tmp_path / "memory.db", **overrides)  # type: ignore[arg-type]
    return TestClient(create_app(settings))


def _learning(client: TestClient) -> LearningStore:
    services = cast(Services, client.app.state.services)  # type: ignore[attr-defined]
    learning = services.learning
    assert learning is not None
    return learning


def test_learning_endpoints_require_the_token(tmp_path: Path) -> None:
    client = _client(tmp_path, access_token="secret")

    assert client.get("/learning").status_code == 401
    assert client.delete("/learning/concepts/x").status_code == 401
    assert client.put("/learning/profile/goal", json={"value": "x"}).status_code == 401
    assert client.delete("/learning/profile/goal").status_code == 401
    assert client.patch("/memory/1", json={"text": "x"}).status_code == 401

    assert client.get("/learning", headers={"Authorization": "Bearer secret"}).status_code == 200


def test_learning_endpoints_say_501_when_memory_is_off(tmp_path: Path) -> None:
    client = TestClient(create_app(Settings(memory_path=tmp_path / "memory.db")))

    assert client.get("/learning").status_code == 501
    assert client.delete("/learning/concepts/x").status_code == 501
    assert client.put("/learning/profile/goal", json={"value": "x"}).status_code == 501
    assert client.delete("/learning/profile/goal").status_code == 501
    assert client.get("/capabilities").json()["learning"] is False


def test_capabilities_report_learning_when_memory_is_on(tmp_path: Path) -> None:
    assert _client(tmp_path).get("/capabilities").json()["learning"] is True


def test_an_empty_learning_view(tmp_path: Path) -> None:
    body = _client(tmp_path).get("/learning").json()

    assert body["due"] == body["weak"] == body["recent"] == []
    assert body["due_total"] == 0
    assert body["stats"] == {"attempts": 0, "correct": 0, "concepts": 0}
    assert body["exam_days_left"] is None
    assert [(i["key"], i["label"], i["value"]) for i in body["profile"]][:2] == [
        ("goal", "目标院校与专业", None),
        ("exam_date", "考试时间", None),
    ]


def test_the_learning_view_shows_concepts_and_the_profile(tmp_path: Path) -> None:
    client = _client(tmp_path)
    store = _learning(client)
    long_ago = datetime(2020, 1, 1, tzinfo=UTC)
    store.record_quiz("c1", "洛必达法则", True, at=long_ago)
    store.record_quiz("c2", "洛必达法则", False, at=long_ago)
    store.record_quiz("c3", "定积分", True, at=long_ago)
    store.set_profile("exam_date", "2999-01-01")

    body = client.get("/learning").json()

    assert body["stats"] == {"attempts": 3, "correct": 2, "concepts": 2}
    assert {c["name"] for c in body["due"]} == {"洛必达法则", "定积分"}
    assert [c["name"] for c in body["weak"]] == ["洛必达法则"]
    assert set(body["recent"][0]) == {
        "name",
        "display",
        "attempts",
        "correct",
        "streak",
        "last_at",
        "due_at",
        "stability",
        "retrievability",
    }
    assert body["due_total"] == 2
    assert body["exam_days_left"] > 0
    exam = next(i for i in body["profile"] if i["key"] == "exam_date")
    assert exam["value"] == "2999-01-01" and exam["updated_at"]


def test_the_lists_are_capped_at_twenty(tmp_path: Path) -> None:
    client = _client(tmp_path)
    for index in range(25):
        _learning(client).record_quiz(f"c{index}", f"点{index}", False, at=T0)

    body = client.get("/learning").json()

    assert len(body["recent"]) == len(body["weak"]) == len(body["due"]) == 20
    assert body["due_total"] == body["stats"]["concepts"] == 25


def test_a_concept_can_be_deleted_by_name(tmp_path: Path) -> None:
    client = _client(tmp_path)
    _learning(client).record_quiz("c1", "L'Hôpital 法则/应用", True, at=T0)

    assert client.delete("/learning/concepts/l'hôpital 法则/应用").status_code == 204
    assert client.delete("/learning/concepts/l'hôpital 法则/应用").status_code == 404
    assert client.get("/learning").json()["recent"] == []


def test_a_concept_can_be_added_to_the_review_over_http(tmp_path: Path) -> None:
    client = _client(tmp_path)

    first = client.post("/learning/concepts", json={"name": " 洛必达 法则 ", "note": "忽略"})
    again = client.post("/learning/concepts", json={"name": "洛必达 法则"})

    assert first.status_code == 201
    assert first.json() == {"name": "洛必达 法则", "display": "洛必达 法则", "created": True}
    assert again.status_code == 200
    assert again.json()["created"] is False
    body = client.get("/learning").json()
    assert [c["name"] for c in body["due"]] == ["洛必达 法则"]
    assert body["due_total"] == 1 and body["weak"] == []


@pytest.mark.parametrize("name", ["", "   ", "字" * (MAX_CONCEPT_CHARS + 1)])
def test_adding_a_bad_concept_name_over_http_is_422(tmp_path: Path, name: str) -> None:
    assert _client(tmp_path).post("/learning/concepts", json={"name": name}).status_code == 422


def test_adding_a_concept_needs_the_token_and_the_learning_store(tmp_path: Path) -> None:
    guarded = _client(tmp_path, access_token="secret")
    assert guarded.post("/learning/concepts", json={"name": "极限"}).status_code == 401
    ok = guarded.post(
        "/learning/concepts", json={"name": "极限"}, headers={"Authorization": "Bearer secret"}
    )
    assert ok.status_code == 201

    off = TestClient(create_app(Settings(memory_path=tmp_path / "off.db")))
    assert off.post("/learning/concepts", json={"name": "极限"}).status_code == 501


def test_the_profile_can_be_set_and_cleared(tmp_path: Path) -> None:
    client = _client(tmp_path)

    put = client.put("/learning/profile/goal", json={"value": " 本校计算机 "})
    assert put.status_code == 200
    assert put.json()["value"] == "本校计算机"
    assert client.get("/learning").json()["profile"][0] == put.json()

    assert client.put("/learning/profile/goal", json={"value": ""}).json()["value"] is None
    client.put("/learning/profile/stage", json={"value": "冲刺"})
    assert client.delete("/learning/profile/stage").status_code == 204
    assert all(i["value"] is None for i in client.get("/learning").json()["profile"])


def test_bad_profile_requests_are_refused(tmp_path: Path) -> None:
    client = _client(tmp_path)

    assert client.put("/learning/profile/mood", json={"value": "好"}).status_code == 404
    assert client.delete("/learning/profile/mood").status_code == 404
    assert (
        client.put(
            "/learning/profile/goal", json={"value": "x" * (MAX_PROFILE_CHARS + 1)}
        ).status_code
        == 422
    )


def test_the_new_methods_pass_cors_preflight(tmp_path: Path) -> None:
    client = _client(tmp_path, cors_origins=["http://localhost:1420"])

    for method in ("PUT", "PATCH", "DELETE"):
        response = client.options(
            "/memory/1",
            headers={
                "Origin": "http://localhost:1420",
                "Access-Control-Request-Method": method,
            },
        )
        assert response.status_code == 200, method


def test_clear_study_selective_atomic_and_no_replay(tmp_path: Path) -> None:
    from asktolearn.services.learning import QuizSnapshot
    from asktolearn.services.plan import PlanStore

    client = _client(tmp_path)
    path = tmp_path / "memory.db"
    learning = _learning(client)
    plan = PlanStore(path)
    task = plan.add("2026-12-14", "复习")
    learning.set_profile("goal", "计算机")
    learning.record_quiz(
        "old", "窗口", False, snapshot=QuizSnapshot("哪一项", ["甲", "乙"], 1, 0, "说明")
    )
    for categories in [[], ["plan", "other"], "learning"]:
        assert client.post("/learning/clear", json={"categories": categories}).status_code == 422
    with sqlite3.connect(path) as db:
        db.execute(
            "CREATE TRIGGER fail BEFORE DELETE ON plan_items "
            "BEGIN SELECT RAISE(ABORT, 'failed'); END"
        )
    with pytest.raises(sqlite3.IntegrityError):
        learning.clear_categories({"plan", "learning"})
    assert learning.stats().attempts == 1 and plan.get(task.id)
    with sqlite3.connect(path) as db:
        db.execute("DROP TRIGGER fail")
    assert (
        client.post("/learning/clear", json={"categories": ["learning", "plan"]}).status_code == 204
    )
    assert not learning.record_quiz("old", "窗口", False)
    assert learning.stats().attempts == 0 and not plan.get(task.id)
    assert learning.open_mistakes() == 1 and learning.profile()
    assert learning.record_quiz("new", "窗口", True)
    assert client.post("/learning/clear", json={"categories": ["mistakes"]}).status_code == 204
    assert not learning.open_mistakes() and learning.stats().attempts == 1
    assert (
        client.post(
            "/learning/clear", json={"categories": ["learning", "mistakes", "plan"]}
        ).status_code
        == 204
    )
    assert not learning.stats().attempts and learning.profile()


def test_clear_requires_token(tmp_path: Path) -> None:
    response = _client(tmp_path, access_token="private").post(
        "/learning/clear", json={"categories": ["learning"]}
    )
    assert response.status_code == 401
