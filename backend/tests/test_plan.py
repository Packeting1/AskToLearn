"""学习计划：存储、接口、set_plan 工具和提示词注入。"""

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
    PlanFull,
    PlanStore,
    build_plan_instructions,
    today_of,
)

TODAY = date(2026, 3, 10)


def _store(tmp_path: Path) -> PlanStore:
    return PlanStore(tmp_path / "memory.db")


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

    store.replace_open([("2026-03-11", "新的甲"), ("2026-03-12", "新的乙")])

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

    store.replace_open([("2026-03-11", "新的甲"), ("2026-03-12", "新的乙")])

    assert [i.text for i in store.view(TODAY)] == ["2026-03-09", "新的甲", "新的乙"]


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

    patched = client.patch(f"/plan/{item['id']}", json={"done": True, "day": "2026-03-11"})
    assert patched.json()["done"] is True
    assert patched.json()["day"] == "2026-03-11"

    view = client.get("/plan", params={"today": "2026-03-10"}).json()
    assert view["today"] == "2026-03-10"
    assert [i["id"] for i in view["items"]] == [item["id"]]

    assert client.delete(f"/plan/{item['id']}").status_code == 204
    assert client.delete(f"/plan/{item['id']}").status_code == 404
    assert client.patch(f"/plan/{item['id']}", json={"done": True}).status_code == 404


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
    assert "- 03-08（逾期） 逾期的" in text
    assert "- 今天 今天的" in text
    assert "- 03-12 后面的" in text
    assert "做完的" not in text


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
    def reply(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        last = messages[-1]
        answers = (
            [part.content for part in last.parts if isinstance(part, ToolReturnPart)]
            if isinstance(last, ModelRequest)
            else []
        )
        if answers:
            results.extend(answers)
            return ModelResponse(parts=[TextPart("好")])
        return ModelResponse(parts=[ToolCallPart(tool, args)])

    return FunctionModel(reply)


def _set_plan(agent: TutorAgent, items: list[dict[str, str]], local_time: str) -> list[Any]:
    results: list[Any] = []
    context = ClientContext(local_time=datetime.fromisoformat(local_time))
    with agent.override(model=_calling("set_plan", {"items": items}, results)):
        agent.run_sync("排计划", deps=context)
    return results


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
