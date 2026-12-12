"""学习计划：存储、接口、set_plan / get_plan / update_plan_item 和提示词注入。"""

import sqlite3
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic_ai.messages import (
    ModelMessage,
    ModelRequest,
    ModelResponse,
    TextPart,
    ToolCallPart,
    ToolReturnPart,
)
from pydantic_ai.models.function import AgentInfo, FunctionModel

from asktolearn.agents.context import ClientContext, TutorAgent
from asktolearn.agents.tutor import build_tutor_agent
from asktolearn.app import create_app
from asktolearn.config import Settings
from asktolearn.services import plan
from asktolearn.services.learning import LearningStore
from asktolearn.services.memory import MemoryStore
from asktolearn.services.plan import (
    PlanDraft,
    PlanFull,
    PlanItem,
    PlanStore,
    build_plan_instructions,
    build_plan_text,
    sync_progress,
    today_of,
    update_plan_text,
)

TODAY = date(2026, 3, 10)


def _store(tmp_path: Path) -> PlanStore:
    return PlanStore(tmp_path / "memory.db")


def _draft(day: str, text: str, **overrides: Any) -> PlanDraft:
    return PlanDraft(day=day, text=text, **overrides)


def test_view_keeps_open_items_and_recently_finished_ones_sorted(tmp_path: Path) -> None:
    store = _store(tmp_path)
    old_open = store.add("2026-01-01", "很久以前没做的")
    old_done = store.add("2026-02-01", "很久以前做完的")
    recent_done = store.add("2026-03-05", "最近做完的")
    later = store.add("2026-03-12", "后面的")
    soon = store.add("2026-03-11", "明天的")
    for item in (old_done, recent_done):
        store.update(item.id, done=True)

    assert [i.id for i in store.view(TODAY)] == [old_open.id, recent_done.id, soon.id, later.id]


def test_update_changes_only_the_given_fields(tmp_path: Path) -> None:
    store = _store(tmp_path)
    item = store.add("2026-03-10", "做真题")

    moved = store.update(item.id, day="2026-03-11")
    assert moved is not None and (moved.day, moved.text, moved.done) == (
        "2026-03-11",
        "做真题",
        False,
    )
    finished = store.update(item.id, done=True, text="做真题 2020")
    assert finished is not None and (finished.text, finished.done) == ("做真题 2020", True)
    reopened = store.update(item.id, done=False)
    assert reopened is not None and reopened.done is False
    assert store.update(99, done=True) is None


def test_reuse_existing_plan_keeps_progress_and_allows_other_days(tmp_path: Path) -> None:
    client = _client(tmp_path)
    body = {"day": "2026-03-11", "text": "极限 · 复查条件", "reuse_existing": True}
    first = client.post("/plan", json=body).json()
    changed = client.patch(f"/plan/{first['id']}", json={"progress": 75}).json()
    assert client.post("/plan", json=body).json() == changed
    assert client.post("/plan", json={**body, "day": "2026-03-12"}).json()["id"] != first["id"]
    assert client.post("/plan", json={**body, "reuse_existing": False}).json()["id"] != first["id"]


def test_add_refuses_when_full(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(plan, "MAX_ITEMS", 2)
    store = _store(tmp_path)
    store.add("2026-03-10", "一")
    store.add("2026-03-10", "二")

    with pytest.raises(PlanFull):
        store.add("2026-03-10", "三")


def test_replace_open_keeps_done_items(tmp_path: Path) -> None:
    store = _store(tmp_path)
    done = store.add("2026-03-09", "做完了")
    store.update(done.id, done=True)
    store.add("2026-03-10", "旧的未完成")

    store.replace_open([_draft("2026-03-11", "新的甲"), _draft("2026-03-12", "新的乙")])

    assert [(i.text, i.done) for i in store.view(TODAY)] == [
        ("做完了", True),
        ("新的甲", False),
        ("新的乙", False),
    ]


def test_replace_open_drops_the_oldest_done_items_to_fit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(plan, "MAX_ITEMS", 3)
    store = _store(tmp_path)
    for day in ("2026-03-07", "2026-03-08", "2026-03-09"):
        store.update(store.add(day, day).id, done=True)

    store.replace_open([_draft("2026-03-11", "新的甲"), _draft("2026-03-12", "新的乙")])

    assert [i.text for i in store.view(TODAY)] == ["2026-03-09", "新的甲", "新的乙"]


# ---- 新列：scope / month / progress / evaluation / suggestion / updated_at ----


def test_an_old_database_gets_the_new_columns_and_keeps_its_rows(tmp_path: Path) -> None:
    path = tmp_path / "memory.db"
    with sqlite3.connect(path) as connection:
        connection.execute(
            "CREATE TABLE plan_items (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL,"
            " text TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)"
        )
        connection.execute(
            "INSERT INTO plan_items (day, text, done, created_at)"
            " VALUES ('2026-03-09', '做完的', 1, '2026-03-09T08:00:00+00:00')"
        )
        connection.execute(
            "INSERT INTO plan_items (day, text, done, created_at)"
            " VALUES ('2026-03-10', '没做的', 0, '2026-03-10T08:00:00+00:00')"
        )

    store = PlanStore(path)
    items = store.view(TODAY)

    # 完整的项补成 100%，没完成的 0%；老库没有的列按日计划、无评价处理。
    assert [(i.text, i.done, i.progress, i.scope, i.month) for i in items] == [
        ("做完的", True, 100, "day", None),
        ("没做的", False, 0, "day", None),
    ]
    assert items[0].updated_at == "2026-03-09T08:00:00+00:00"
    assert (items[0].evaluation, items[0].suggestion) == ("", "")

    # 迁移之后照样能写新列；再开一次不会重复加列。
    assert store.update(items[1].id, progress=50) is not None
    assert PlanStore(path).get(items[1].id).progress == 50  # type: ignore[union-attr]


def test_month_items_land_on_the_first_and_keep_their_month(tmp_path: Path) -> None:
    store = _store(tmp_path)

    item = store.add("2026-03-20", "这个月过完高数第一轮", scope="month")
    assert (item.day, item.month, item.scope) == ("2026-03-01", "2026-03", "month")
    assert store.add("2026-04-01", "四月目标", scope="month").month == "2026-04"

    with pytest.raises(ValueError):
        store.add("2026-03-10", "对不上", scope="month", month="2026-04")
    with pytest.raises(ValueError):
        store.add("2026-03-10", "日计划不要月份", scope="day", month="2026-03")
    with pytest.raises(ValueError):
        store.add("2026-03-10", "不认识的类型", scope="week")


def test_done_and_progress_follow_each_other(tmp_path: Path) -> None:
    store = _store(tmp_path)
    item = store.add("2026-03-10", "做真题")

    finished = store.update(item.id, progress=100)
    assert finished is not None and (finished.done, finished.progress) == (True, 100)
    # 取消勾选就把进度归零，不留「没做完但 100%」这种矛盾状态
    reopened = store.update(item.id, done=False)
    assert reopened is not None and (reopened.done, reopened.progress) == (False, 0)
    half = store.update(item.id, progress=50)
    assert half is not None and (half.done, half.progress) == (False, 50)
    # 两个都给的时候以进度为准
    both = store.update(item.id, done=False, progress=75)
    assert both is not None and (both.done, both.progress) == (False, 75)
    assert store.update(item.id, progress=100).done is True  # type: ignore[union-attr]

    with pytest.raises(ValueError):
        store.update(item.id, progress=101)

    assert sync_progress(None, None) is None
    assert sync_progress(True, None) == (True, 100)
    assert sync_progress(None, 0) == (False, 0)


def test_update_writes_the_notes_and_touches_updated_at(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = _store(tmp_path)
    item = store.add("2026-03-10", "做真题")
    monkeypatch.setattr(plan, "_now", lambda: "2026-03-11T01:00:00+00:00")

    changed = store.update(item.id, evaluation="第三章错得多", suggestion="先重做 5 道同类题")

    assert changed is not None
    assert changed.updated_at == "2026-03-11T01:00:00+00:00"
    assert (changed.evaluation, changed.suggestion) == ("第三章错得多", "先重做 5 道同类题")
    with pytest.raises(ValueError):
        store.update(item.id, evaluation="长" * (plan.MAX_NOTE_CHARS + 1))


def test_a_finished_month_goal_stays_in_view_for_its_month(tmp_path: Path) -> None:
    store = _store(tmp_path)
    goal = store.add("2026-03-01", "三月目标", scope="month")
    store.update(goal.id, progress=100)

    # 3 月 20 日时 1 号已经超过 14 天的保留期，本月目标还得在；到了 4 月就不用留了。
    assert [i.id for i in store.view(date(2026, 3, 20))] == [goal.id]
    assert store.view(date(2026, 4, 20)) == []


def test_a_month_item_moves_with_its_month(tmp_path: Path) -> None:
    store = _store(tmp_path)
    goal = store.add("2026-03-01", "三月目标", scope="month")

    moved = store.update(goal.id, month="2026-04")
    assert moved is not None and (moved.day, moved.month) == ("2026-04-01", "2026-04")
    moved_day = store.update(goal.id, day="2026-05-20")
    assert moved_day is not None and (moved_day.day, moved_day.month) == ("2026-05-01", "2026-05")


# ---- 接口 ----


def _client(tmp_path: Path, **overrides: object) -> TestClient:
    settings = Settings(memory_enabled=True, memory_path=tmp_path / "memory.db", **overrides)  # type: ignore[arg-type]
    return TestClient(create_app(settings))


def test_endpoints_require_the_token(tmp_path: Path) -> None:
    client = _client(tmp_path, access_token="secret")

    assert client.get("/plan").status_code == 401
    assert client.post("/plan", json={"day": "2026-03-10", "text": "x"}).status_code == 401
    assert client.delete("/plan").status_code == 401
    assert client.get("/plan", headers={"Authorization": "Bearer secret"}).status_code == 200


def test_endpoints_say_501_when_memory_is_off(tmp_path: Path) -> None:
    client = TestClient(create_app(Settings(memory_path=tmp_path / "memory.db")))

    assert client.get("/plan").status_code == 501
    assert client.post("/plan", json={"day": "2026-03-10", "text": "x"}).status_code == 501
    assert client.patch("/plan/1", json={"done": True}).status_code == 501
    assert client.delete("/plan/1").status_code == 501
    assert client.delete("/plan").status_code == 501


def test_plan_round_trip(tmp_path: Path) -> None:
    client = _client(tmp_path)

    created = client.post("/plan", json={"day": "2026-03-10", "text": "高数第一章"})
    assert created.status_code == 200
    item = created.json()
    assert (item["day"], item["text"], item["done"]) == ("2026-03-10", "高数第一章", False)
    # 老客户端不传 scope：按日计划建，新字段有默认值
    assert (item["scope"], item["month"], item["progress"]) == ("day", None, 0)
    assert (item["evaluation"], item["suggestion"]) == ("", "")

    patched = client.patch(f"/plan/{item['id']}", json={"done": True, "day": "2026-03-11"})
    assert patched.json()["done"] is True
    assert patched.json()["day"] == "2026-03-11"
    assert patched.json()["progress"] == 100

    view = client.get("/plan", params={"today": "2026-03-10"}).json()
    assert view["today"] == "2026-03-10"
    assert [i["id"] for i in view["items"]] == [item["id"]]
    # 老字段都在，新字段也带上
    assert set(view["items"][0]) == {
        "id",
        "day",
        "text",
        "done",
        "created_at",
        "scope",
        "month",
        "progress",
        "evaluation",
        "suggestion",
        "updated_at",
    }

    assert client.delete(f"/plan/{item['id']}").status_code == 204
    assert client.delete(f"/plan/{item['id']}").status_code == 404
    assert client.patch(f"/plan/{item['id']}", json={"done": True}).status_code == 404


def test_month_items_round_trip(tmp_path: Path) -> None:
    client = _client(tmp_path)

    created = client.post(
        "/plan", json={"day": "2026-03-18", "text": "过完高数第一轮", "scope": "month"}
    )
    item = created.json()
    assert (item["day"], item["month"], item["scope"]) == ("2026-03-01", "2026-03", "month")

    # 只给 month 也能挪到下个月
    moved = client.patch(f"/plan/{item['id']}", json={"month": "2026-04"})
    assert moved.json()["month"] == "2026-04"
    assert moved.json()["day"] == "2026-04-01"

    view = client.get("/plan", params={"today": "2026-04-10"}).json()
    assert [(i["scope"], i["month"]) for i in view["items"]] == [("month", "2026-04")]


def test_progress_and_done_stay_in_step_over_the_api(tmp_path: Path) -> None:
    client = _client(tmp_path)
    item = client.post("/plan", json={"day": "2026-03-10", "text": "做真题"}).json()

    half = client.patch(f"/plan/{item['id']}", json={"progress": 50}).json()
    assert (half["progress"], half["done"]) == (50, False)
    full = client.patch(f"/plan/{item['id']}", json={"progress": 100}).json()
    assert (full["progress"], full["done"]) == (100, True)
    back = client.patch(f"/plan/{item['id']}", json={"done": False}).json()
    assert (back["progress"], back["done"]) == (0, False)


def test_patch_rejects_empty_and_out_of_range_bodies(tmp_path: Path) -> None:
    client = _client(tmp_path)
    item = client.post("/plan", json={"day": "2026-03-10", "text": "x"}).json()

    assert client.patch(f"/plan/{item['id']}", json={}).status_code == 422
    assert client.patch(f"/plan/{item['id']}", json={"progress": 101}).status_code == 422
    assert client.patch(f"/plan/{item['id']}", json={"progress": -1}).status_code == 422
    assert client.patch(f"/plan/{item['id']}", json={"month": "2026-13"}).status_code == 422
    # 日计划不能带月份；月计划的日期和月份要对得上
    assert client.patch(f"/plan/{item['id']}", json={"month": "2026-04"}).status_code == 422
    goal = client.post("/plan", json={"day": "2026-03-01", "text": "目标", "scope": "month"}).json()
    assert (
        client.patch(
            f"/plan/{goal['id']}", json={"month": "2026-04", "day": "2026-05-02"}
        ).status_code
        == 422
    )


def test_today_defaults_to_the_server_date_and_drives_the_countdown(tmp_path: Path) -> None:
    client = _client(tmp_path)
    assert client.get("/plan").json()["today"] == date.today().isoformat()
    assert client.get("/plan").json()["exam_days_left"] is None

    client.put("/learning/profile/exam_date", json={"value": "2026-12-26"})
    view = client.get("/plan", params={"today": "2026-12-16"}).json()

    assert view["exam_days_left"] == 10


def test_clearing_the_plan(tmp_path: Path) -> None:
    client = _client(tmp_path)
    client.post("/plan", json={"day": "2026-03-10", "text": "a"})

    assert client.delete("/plan").status_code == 204
    assert client.get("/plan").json()["items"] == []


@pytest.mark.parametrize(
    "body",
    [
        {"day": "2026-02-30", "text": "x"},
        {"day": "明天", "text": "x"},
        {"day": "20260310", "text": "x"},
        {"day": "2026-03-10", "text": ""},
        {"day": "2026-03-10", "text": "x" * 81},
    ],
)
def test_invalid_items_are_422(tmp_path: Path, body: dict[str, str]) -> None:
    client = _client(tmp_path)

    assert client.post("/plan", json=body).status_code == 422
    item = client.post("/plan", json={"day": "2026-03-10", "text": "x"}).json()
    assert (
        client.patch(f"/plan/{item['id']}", json={k: v for k, v in body.items()}).status_code == 422
    )


def test_an_invalid_today_is_422(tmp_path: Path) -> None:
    assert _client(tmp_path).get("/plan", params={"today": "2026-13-01"}).status_code == 422


def test_a_full_plan_is_409(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(plan, "MAX_ITEMS", 1)
    client = _client(tmp_path)
    client.post("/plan", json={"day": "2026-03-10", "text": "a"})

    assert client.post("/plan", json={"day": "2026-03-10", "text": "b"}).status_code == 409


# ---- 提示词注入 ----


def test_instructions_for_an_empty_plan(tmp_path: Path) -> None:
    assert "没有未完成" in build_plan_instructions(_store(tmp_path), TODAY)


def test_instructions_split_today_overdue_and_upcoming(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.add("2026-03-08", "逾期的")
    store.add("2026-03-10", "今天的")
    store.add("2026-03-12", "后面的")
    store.update(store.add("2026-03-10", "今天做完的").id, done=True)

    text = build_plan_instructions(store, TODAY)

    assert "今天未完成 1 项，逾期未完成 1 项，之后还有 1 项" in text
    assert "- [#1] 03-08（逾期） 逾期的（进度 0%）" in text
    assert "- [#2] 今天 今天的（进度 0%）" in text
    assert "- [#3] 03-12 后面的（进度 0%）" in text
    assert "做完的" not in text


def test_instructions_carry_the_month_goals_progress_and_notes(tmp_path: Path) -> None:
    store = _store(tmp_path)
    goal = store.add("2026-03-01", "过完高数第一轮", scope="month")
    store.update(goal.id, progress=60, evaluation="还剩两章", suggestion="每天一章")
    store.add("2026-04-01", "四月再刷真题", scope="month")

    text = build_plan_instructions(store, TODAY)

    assert "本月目标 1 项" in text
    assert "- [#1] 本月 过完高数第一轮（进度 60%） 评价：还剩两章 建议：每天一章" in text
    # 下个月的目标也提一句，模型才知道别乱动
    assert "2026-04（之后）" in text


def test_instructions_are_capped_in_items_and_length(tmp_path: Path) -> None:
    store = _store(tmp_path)
    for number in range(30):
        store.add(f"2026-03-{1 + number % 9:02d}", "长" * 80)
        store.add(f"2026-03-{10 + number % 15:02d}", "长" * 80)

    text = build_plan_instructions(store, TODAY)

    assert len(text) <= plan.MAX_PROMPT_CHARS
    assert text.count("\n- ") <= plan.MAX_PROMPT_ITEMS


def test_today_comes_from_the_client_local_time() -> None:
    local = datetime.fromisoformat("2026-03-10T23:30:00+08:00")

    assert today_of(local) == date(2026, 3, 10)
    assert today_of(None) == date.today()


# ---- Agent ----


def _agent(tmp_path: Path) -> tuple[TutorAgent, PlanStore]:
    path = tmp_path / "memory.db"
    store = PlanStore(path)
    agent = build_tutor_agent(
        Settings(llm_model="mock", memory_enabled=True),
        MemoryStore(path),
        LearningStore(path),
        store,
    )
    return agent, store


def _calling(tool: str, args: dict[str, Any], results: list[Any]) -> FunctionModel:
    """第一次调用工具；拿到工具结果（或被打回重试的提示）就收下并回一句正文。"""

    def reply(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        last = messages[-1]
        answers: list[str] = []
        if isinstance(last, ModelRequest):
            for part in last.parts:
                if isinstance(part, ToolReturnPart):
                    answers.append(str(part.content))
                    continue
                # 入参不合格时是重试提示；读它的 model_response，不 import 已弃用的类。
                response = getattr(part, "model_response", None)
                if callable(response):
                    answers.append(str(response()))
        if answers:
            results.extend(answers)
            return ModelResponse(parts=[TextPart("好")])
        return ModelResponse(parts=[ToolCallPart(tool, args)])

    return FunctionModel(reply)


def _call(
    agent: TutorAgent,
    tool: str,
    args: dict[str, Any],
    local_time: str = "2026-03-10T09:00:00+08:00",
) -> list[Any]:
    results: list[Any] = []
    context = ClientContext(local_time=datetime.fromisoformat(local_time))
    with agent.override(model=_calling(tool, args, results)):
        agent.run_sync("排计划", deps=context)
    return results


def _set_plan(agent: TutorAgent, items: list[dict[str, Any]], local_time: str) -> list[Any]:
    return _call(agent, "set_plan", {"items": items}, local_time)


def test_set_plan_replaces_open_items_and_keeps_done_ones(tmp_path: Path) -> None:
    agent, store = _agent(tmp_path)
    store.update(store.add("2026-03-09", "做完的").id, done=True)
    store.add("2026-03-10", "旧的未完成")

    results = _set_plan(
        agent,
        [{"day": "2026-03-10", "text": "新的甲"}, {"day": "2026-03-11", "text": "新的乙"}],
        "2026-03-10T09:00:00+08:00",
    )

    assert results == ["已排好 2 项。"]
    assert [(i.text, i.done) for i in store.view(TODAY)] == [
        ("做完的", True),
        ("新的甲", False),
        ("新的乙", False),
    ]


@pytest.mark.parametrize("day", ["2026-03-08", "2027-04-15"])
def test_set_plan_rejects_days_outside_the_window(tmp_path: Path, day: str) -> None:
    agent, store = _agent(tmp_path)
    store.add("2026-03-10", "原来的")

    results = _set_plan(agent, [{"day": day, "text": "x"}], "2026-03-10T09:00:00+08:00")

    assert "不在" in results[0]
    assert [i.text for i in store.view(TODAY)] == ["原来的"]


def test_set_plan_accepts_yesterday_and_400_days_ahead(tmp_path: Path) -> None:
    agent, store = _agent(tmp_path)

    _set_plan(
        agent,
        [{"day": "2026-03-09", "text": "昨天"}, {"day": "2027-04-14", "text": "很远"}],
        "2026-03-10T09:00:00+08:00",
    )

    assert [i.text for i in store.view(TODAY)] == ["昨天", "很远"]


def test_set_plan_refuses_more_than_60_items(tmp_path: Path) -> None:
    agent, store = _agent(tmp_path)
    items = [{"day": "2026-03-10", "text": f"项 {n}"} for n in range(61)]

    _set_plan(agent, items, "2026-03-10T09:00:00+08:00")

    assert store.view(TODAY) == []


def test_a_failed_write_does_not_fail_the_chat(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    agent, _ = _agent(tmp_path)

    def broken(self: PlanStore, entries: object) -> None:
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr(PlanStore, "replace_open", broken)

    results = _set_plan(agent, [{"day": "2026-03-10", "text": "x"}], "2026-03-10T09:00:00+08:00")

    assert results == ["这次没能保存计划，请继续回答。"]


def test_set_plan_writes_day_and_month_items(tmp_path: Path) -> None:
    agent, store = _agent(tmp_path)

    results = _set_plan(
        agent,
        [
            {"day": "2026-03-10", "text": "今天的"},
            {"day": "2026-03-18", "text": "本月过完线代", "scope": "month"},
        ],
        "2026-03-10T09:00:00+08:00",
    )

    assert results == ["已排好 2 项。"]
    assert [(i.text, i.scope, i.day, i.month) for i in store.view(TODAY)] == [
        ("本月过完线代", "month", "2026-03-01", "2026-03"),
        ("今天的", "day", "2026-03-10", None),
    ]


def test_set_plan_allows_a_month_goal_for_the_current_month(tmp_path: Path) -> None:
    """本月的目标落在 1 号，今天可能已经月中：按月份判断窗口，不按那一天。"""
    agent, store = _agent(tmp_path)

    results = _set_plan(
        agent,
        [{"day": "2026-03-05", "text": "本月目标", "scope": "month"}],
        "2026-03-10T09:00:00+08:00",
    )

    assert results == ["已排好 1 项。"]
    assert [(i.day, i.month) for i in store.view(TODAY)] == [("2026-03-01", "2026-03")]


def test_set_plan_rejects_a_month_goal_far_outside_the_window(tmp_path: Path) -> None:
    agent, store = _agent(tmp_path)

    results = _set_plan(
        agent,
        [{"day": "2026-01-05", "text": "上个月的目标", "scope": "month"}],
        "2026-03-10T09:00:00+08:00",
    )

    assert "月份" in results[0]
    assert store.view(TODAY) == []


def test_set_plan_leaves_the_month_goals_alone_when_only_days_come(tmp_path: Path) -> None:
    agent, store = _agent(tmp_path)
    store.add("2026-03-01", "本月目标", scope="month")
    store.add("2026-03-10", "旧的日计划")

    _set_plan(agent, [{"day": "2026-03-10", "text": "新的日计划"}], "2026-03-10T09:00:00+08:00")

    assert [i.text for i in store.view(TODAY)] == ["本月目标", "新的日计划"]


def test_set_plan_keeps_the_progress_and_notes_of_items_it_repeats(tmp_path: Path) -> None:
    agent, store = _agent(tmp_path)
    item = store.add("2026-03-10", "做真题")
    store.update(item.id, progress=50, evaluation="做到极限了", suggestion="明天补线代")

    _set_plan(
        agent,
        [{"day": "2026-03-11", "text": "做真题 2020", "id": item.id}],
        "2026-03-10T09:00:00+08:00",
    )

    (updated,) = store.view(TODAY)
    assert (updated.id, updated.day, updated.text) == (item.id, "2026-03-11", "做真题 2020")
    assert (updated.progress, updated.evaluation, updated.suggestion) == (
        50,
        "做到极限了",
        "明天补线代",
    )


def test_set_plan_writes_progress_and_notes_given_by_the_model(tmp_path: Path) -> None:
    agent, store = _agent(tmp_path)

    _set_plan(
        agent,
        [
            {
                "day": "2026-03-10",
                "text": "做真题",
                "progress": 100,
                "evaluation": "做完了",
                "suggestion": "接着做下一章",
            }
        ],
        "2026-03-10T09:00:00+08:00",
    )

    (item,) = store.view(TODAY)
    assert (item.done, item.progress) == (True, 100)
    assert (item.evaluation, item.suggestion) == ("做完了", "接着做下一章")


# ---- get_plan / update_plan_item ----


def test_get_plan_lists_the_items_with_ids_and_progress(tmp_path: Path) -> None:
    agent, store = _agent(tmp_path)
    goal = store.add("2026-03-01", "过完高数第一轮", scope="month")
    store.update(goal.id, progress=40, evaluation="慢了一点")
    today_item = store.add("2026-03-10", "做 2020 真题")

    (text,) = _call(agent, "get_plan", {})

    assert f"[#{today_item.id}] 今天 做 2020 真题" in text
    assert f"[#{goal.id}] 本月 过完高数第一轮（进度 40%）" in text
    assert "评价：慢了一点" in text


def test_get_plan_says_when_there_is_nothing(tmp_path: Path) -> None:
    agent, _ = _agent(tmp_path)

    (text,) = _call(agent, "get_plan", {})

    assert "还没有任何计划项" in text


def test_get_plan_survives_a_broken_database(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    agent, _ = _agent(tmp_path)

    def broken(self: PlanStore, today: date) -> list[PlanItem]:
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr(PlanStore, "view", broken)

    (text,) = _call(agent, "get_plan", {})

    assert "没能读到" in text


def test_update_plan_item_writes_the_progress_and_notes(tmp_path: Path) -> None:
    agent, store = _agent(tmp_path)
    item = store.add("2026-03-10", "做真题")

    (text,) = _call(
        agent,
        "update_plan_item",
        {"item_id": item.id, "progress": 100, "evaluation": "做完了", "suggestion": "做下一章"},
    )

    assert "进度 100%" in text and "已完成" in text
    updated = store.get(item.id)
    assert updated is not None and (updated.done, updated.progress) == (True, 100)
    assert (updated.evaluation, updated.suggestion) == ("做完了", "做下一章")


def test_update_plan_item_rejects_an_unknown_id(tmp_path: Path) -> None:
    agent, store = _agent(tmp_path)
    item = store.add("2026-03-10", "做真题")

    (text,) = _call(agent, "update_plan_item", {"item_id": 9999, "progress": 50})

    assert "没有编号为 9999" in text
    unchanged = store.get(item.id)
    assert unchanged is not None and unchanged.progress == 0


def test_update_plan_item_needs_at_least_one_field(tmp_path: Path) -> None:
    agent, store = _agent(tmp_path)
    item = store.add("2026-03-10", "做真题")

    (text,) = _call(agent, "update_plan_item", {"item_id": item.id})

    assert "至少" in text
    unchanged = store.get(item.id)
    assert unchanged is not None and unchanged.progress == 0


def test_update_plan_item_rejects_a_progress_over_100(tmp_path: Path) -> None:
    agent, store = _agent(tmp_path)
    item = store.add("2026-03-10", "做真题")

    (text,) = _call(agent, "update_plan_item", {"item_id": item.id, "progress": 120})

    assert "100" in text
    unchanged = store.get(item.id)
    assert unchanged is not None and unchanged.progress == 0


def test_update_plan_item_survives_a_broken_database(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    agent, store = _agent(tmp_path)
    item = store.add("2026-03-10", "做真题")

    def broken(self: PlanStore, item_id: int, **changes: object) -> None:
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr(PlanStore, "update", broken)

    (text,) = _call(agent, "update_plan_item", {"item_id": item.id, "progress": 50})

    assert "没能更新" in text


def test_the_tool_text_helpers_summarize_the_plan(tmp_path: Path) -> None:
    store = _store(tmp_path)
    item = store.add("2026-03-10", "做真题")
    store.update(item.id, progress=50, evaluation="一半了")

    text = build_plan_text(store, TODAY)
    assert "[#" in text and "进度 50%" in text and "评价：一半了" in text

    changed = store.get(item.id)
    assert changed is not None
    assert "进度 50%" in update_plan_text(changed)


def _seen_instructions(agent: TutorAgent, deps: ClientContext | None) -> str:
    seen: list[str] = []

    def reply(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        seen.append(info.instructions or "")
        return ModelResponse(parts=[TextPart("好")])

    with agent.override(model=FunctionModel(reply)):
        agent.run_sync("你好", deps=deps)
    return seen[0]


def test_the_plan_reaches_the_prompt_relative_to_the_client_today(tmp_path: Path) -> None:
    agent, store = _agent(tmp_path)
    store.add("2026-03-08", "补上周的错题")

    seen = _seen_instructions(
        agent, ClientContext(local_time=datetime(2026, 3, 10, 9, 0, tzinfo=UTC))
    )

    assert "逾期未完成 1 项" in seen
    assert "补上周的错题" in seen


def test_a_plan_read_failure_only_drops_the_plan(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    agent, _ = _agent(tmp_path)

    def broken(self: PlanStore, today: date) -> list[Any]:
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr(PlanStore, "view", broken)

    seen = _seen_instructions(agent, None)

    assert plan.PLAN_HEADING not in seen
    assert "学习情况" in seen


def test_set_plan_needs_the_plan_store(tmp_path: Path) -> None:
    names: dict[str, set[str]] = {}

    def reply(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        names["seen"] = {tool.name for tool in info.function_tools}
        return ModelResponse(parts=[TextPart("好")])

    path = tmp_path / "memory.db"
    for label, store in {"without": None, "with": PlanStore(path)}.items():
        agent = build_tutor_agent(
            Settings(llm_model="mock"), MemoryStore(path), LearningStore(path), store
        )
        with agent.override(model=FunctionModel(reply)):
            agent.run_sync("你好")
        names[label] = names["seen"]

    assert "set_plan" not in names["without"]
    assert "set_plan" in names["with"]
    assert not {"get_plan", "update_plan_item"} & names["without"]
    assert {"get_plan", "update_plan_item"} <= names["with"]
