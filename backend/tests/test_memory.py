import asyncio
import json
import sqlite3
import threading
from collections.abc import AsyncIterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic_ai.messages import (
    ModelMessage,
    ModelResponse,
    TextPart,
    ToolCallPart,
    ToolReturnPart,
)
from pydantic_ai.models.function import (
    AgentInfo,
    DeltaToolCall,
    DeltaToolCalls,
    FunctionModel,
)

from asktolearn.agents.context import TutorAgent
from asktolearn.agents.tutor import (
    MAX_MEMORY_CHARS,
    MAX_MEMORY_NOTES,
    MEMORY_HEADING,
    build_memory_instructions,
    build_tutor_agent,
)
from asktolearn.app import create_app
from asktolearn.config import Settings
from asktolearn.services.memory import MAX_NOTE_CHARS, MemoryStore, Note

# ---- 存储 ----


def _store(tmp_path: Path, *, max_notes: int = 50) -> MemoryStore:
    return MemoryStore(tmp_path / "memory.db", max_notes=max_notes)


def test_notes_are_stored_and_listed(tmp_path: Path) -> None:
    store = _store(tmp_path)

    first = store.add_note("极限的复合运算常错")
    second = store.add_note("目标院校：本校计算机")

    assert store.list_notes() == [first, second]
    assert first.id < second.id
    assert first.text == "极限的复合运算常错"
    assert first.created_at  # 时间戳由 SQLite 之外写入，只要求非空


def test_the_same_note_is_not_stored_twice(tmp_path: Path) -> None:
    store = _store(tmp_path)

    first = store.add_note("目标院校：本校计算机")
    again = store.add_note("  目标院校：本校计算机\n")

    assert again == first
    assert len(store.list_notes()) == 1


def test_the_oldest_notes_are_dropped_when_full(tmp_path: Path) -> None:
    store = _store(tmp_path, max_notes=3)

    for index in range(5):
        store.add_note(f"第 {index} 条")

    assert [note.text for note in store.list_notes()] == ["第 2 条", "第 3 条", "第 4 条"]


def test_blank_and_oversized_notes_are_rejected(tmp_path: Path) -> None:
    store = _store(tmp_path)

    with pytest.raises(ValueError, match="不能为空"):
        store.add_note("  \n ")
    with pytest.raises(ValueError, match=str(MAX_NOTE_CHARS)):
        store.add_note("x" * (MAX_NOTE_CHARS + 1))
    assert store.list_notes() == []


def test_deleting_one_note_and_clearing_all(tmp_path: Path) -> None:
    store = _store(tmp_path)
    kept = store.add_note("留在原地的")
    removed = store.add_note("要删掉的")

    assert store.delete_note(removed.id) is True
    assert store.delete_note(removed.id) is False
    assert store.list_notes() == [kept]

    store.clear()
    assert store.list_notes() == []


def test_the_file_and_its_folder_are_created_on_first_use(tmp_path: Path) -> None:
    store = MemoryStore(tmp_path / "nested" / "data" / "memory.db")
    assert not (tmp_path / "nested").exists()

    store.add_note("第一条")

    assert (tmp_path / "nested" / "data" / "memory.db").is_file()


def test_two_stores_can_share_one_file(tmp_path: Path) -> None:
    # 配置页保存后会同时存在新旧两个 store，指向同一个文件不能互相锁住。
    first = _store(tmp_path)
    second = _store(tmp_path)

    first.add_note("从第一个实例写的")
    second.add_note("从第二个实例写的")

    assert [note.text for note in first.list_notes()] == [
        "从第一个实例写的",
        "从第二个实例写的",
    ]


def test_the_same_note_added_from_many_threads_is_stored_once(tmp_path: Path) -> None:
    store = _store(tmp_path)
    workers = 16
    barrier = threading.Barrier(workers)

    def add() -> Note:
        barrier.wait()  # 让所有线程同时开始，才能撞上"先查后插"的缝隙
        return store.add_note("目标院校：本校计算机")

    with ThreadPoolExecutor(workers) as pool:
        notes = [future.result() for future in [pool.submit(add) for _ in range(workers)]]

    assert len({note.id for note in notes}) == 1
    assert len(store.list_notes()) == 1


def test_different_notes_added_from_many_threads_all_land(tmp_path: Path) -> None:
    store = _store(tmp_path, max_notes=100)

    with ThreadPoolExecutor(8) as pool:
        for future in [pool.submit(store.add_note, f"第 {index} 条") for index in range(40)]:
            future.result()

    assert len(store.list_notes()) == 40


def test_duplicates_in_an_old_database_are_merged_on_first_use(tmp_path: Path) -> None:
    path = tmp_path / "memory.db"
    with sqlite3.connect(path) as connection:
        connection.execute(
            "CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT,"
            " text TEXT NOT NULL, created_at TEXT NOT NULL)"
        )
        connection.executemany(
            "INSERT INTO notes (text, created_at) VALUES (?, '2026-01-01T00:00:00+00:00')",
            [("甲",), ("乙",), ("甲",), ("丙",), ("乙",)],
        )
    store = MemoryStore(path)

    assert [(note.id, note.text) for note in store.list_notes()] == [
        (1, "甲"),
        (2, "乙"),
        (4, "丙"),
    ]
    assert store.add_note("甲").id == 1


def test_the_database_itself_refuses_a_duplicate_note(tmp_path: Path) -> None:
    # 并发时靠数据库的唯一约束兜底，而不是靠先查后插。
    _store(tmp_path).add_note("甲")

    with (
        sqlite3.connect(tmp_path / "memory.db") as connection,
        pytest.raises(sqlite3.IntegrityError),
    ):
        connection.execute("INSERT INTO notes (text, created_at) VALUES ('甲', 'x')")


def test_the_schema_is_only_set_up_once_per_store(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.add_note("第一条")
    store._db._schema = "THIS IS NOT SQL"  # pyright: ignore[reportPrivateUsage]

    store.add_note("第二条")

    assert len(store.list_notes()) == 2


def test_the_table_comes_back_if_the_file_is_deleted(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.add_note("第一条")
    (tmp_path / "memory.db").unlink()

    assert store.list_notes() == []
    assert store.add_note("第二条").text == "第二条"


def test_notes_have_a_kind_that_defaults_to_other(tmp_path: Path) -> None:
    store = _store(tmp_path)

    plain = store.add_note("目标院校：本校")
    habit = store.add_note("总漏掉定义域", "habit")

    assert (plain.kind, habit.kind) == ("other", "habit")
    assert [note.kind for note in store.list_notes()] == ["other", "habit"]
    with pytest.raises(ValueError, match="类别"):
        store.add_note("x", "mood")  # type: ignore[arg-type]


def test_an_old_database_gets_the_kind_column_with_other(tmp_path: Path) -> None:
    path = tmp_path / "memory.db"
    with sqlite3.connect(path) as connection:
        connection.execute(
            "CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT,"
            " text TEXT NOT NULL, created_at TEXT NOT NULL)"
        )
        connection.execute("INSERT INTO notes (text, created_at) VALUES ('旧的', 'x')")

    store = MemoryStore(path)
    store.add_note("新的", "confusion")
    MemoryStore(path).list_notes()  # 第二个实例再迁移一次不能报错

    assert [(note.text, note.kind) for note in store.list_notes()] == [
        ("旧的", "other"),
        ("新的", "confusion"),
    ]


def test_replacing_a_note_rewrites_it_in_place(tmp_path: Path) -> None:
    store = _store(tmp_path)
    old = store.add_note("洛必达法则常错", "habit")
    other = store.add_note("目标院校：本校")

    new = store.add_note("洛必达法则已掌握", "other", replaces=old.id)

    assert (new.id, new.text, new.kind) == (old.id, "洛必达法则已掌握", "other")
    assert new.created_at == old.created_at
    assert [note.text for note in store.list_notes()] == ["洛必达法则已掌握", other.text]


def test_replacing_a_missing_note_adds_a_new_one(tmp_path: Path) -> None:
    store = _store(tmp_path)

    note = store.add_note("新的一条", replaces=999)

    assert store.list_notes() == [note]


def test_replacing_with_the_text_of_another_note_merges_into_it(tmp_path: Path) -> None:
    store = _store(tmp_path)
    old = store.add_note("旧的说法")
    keep = store.add_note("已有的说法")

    result = store.add_note("已有的说法", "habit", replaces=old.id)

    assert result == keep
    assert store.list_notes() == [keep]


def test_replacing_validates_the_new_text_before_touching_the_old_note(tmp_path: Path) -> None:
    store = _store(tmp_path)
    old = store.add_note("旧的说法")

    with pytest.raises(ValueError, match="不能为空"):
        store.add_note(" ", replaces=old.id)

    assert store.list_notes() == [old]


def test_updating_a_note_changes_its_text_and_optionally_its_kind(tmp_path: Path) -> None:
    store = _store(tmp_path)
    note = store.add_note("总漏掉定义域", "habit")

    edited = store.update_note(note.id, "  总是漏掉\n定义域 ")
    assert edited is not None
    assert (edited.text, edited.kind) == ("总是漏掉 定义域", "habit")  # kind 缺省不变

    moved = store.update_note(note.id, "总是漏掉 定义域", "confusion")
    assert moved is not None and moved.kind == "confusion"
    assert store.list_notes() == [moved]


def test_updating_a_missing_note_returns_none_and_clashes_are_refused(tmp_path: Path) -> None:
    store = _store(tmp_path)
    first = store.add_note("甲")
    second = store.add_note("乙")

    assert store.update_note(999, "丙") is None
    with pytest.raises(ValueError, match="相同"):
        store.update_note(second.id, "甲")
    with pytest.raises(ValueError, match="不能为空"):
        store.update_note(first.id, " ")
    with pytest.raises(ValueError, match="类别"):
        store.update_note(first.id, "甲", "mood")  # type: ignore[arg-type]
    assert store.list_notes() == [first, second]


# ---- 注入提示词 ----


def test_there_is_nothing_to_inject_without_notes(tmp_path: Path) -> None:
    assert build_memory_instructions(_store(tmp_path)) is None


def test_the_newest_twenty_notes_are_injected(tmp_path: Path) -> None:
    store = _store(tmp_path)
    for index in range(MAX_MEMORY_NOTES + 5):
        store.add_note(f"第 {index} 条")

    text = build_memory_instructions(store)

    assert text is not None
    assert text.startswith(MEMORY_HEADING)
    assert "第 24 条" in text
    assert "第 4 条" not in text
    assert text.count("\n- ") == MAX_MEMORY_NOTES


def test_the_injected_notes_stop_at_the_character_budget(tmp_path: Path) -> None:
    store = _store(tmp_path)
    # 每条 100 字，预算 1000 字，正好放得下 10 条。
    for index in range(20):
        store.add_note(f"{index:03d}" + "x" * 97)

    text = build_memory_instructions(store)

    assert text is not None
    assert text.count("\n- ") == MAX_MEMORY_CHARS // 100


# ---- Agent ----


def _settings(**overrides: object) -> Settings:
    return Settings(llm_model="mock", **overrides)  # type: ignore[arg-type]


def _use_model(monkeypatch: pytest.MonkeyPatch, model: FunctionModel) -> None:
    def build_mock_model(_: Settings) -> FunctionModel:
        return model

    monkeypatch.setattr("asktolearn.agents.tutor.build_model", build_mock_model)


def _recording_model(seen: list[tuple[str, list[str]]]) -> FunctionModel:
    """每次请求记下模型看到的指令和工具名，然后直接回答，不调用任何工具。"""

    def reply(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        seen.append((info.instructions or "", [tool.name for tool in info.function_tools]))
        return ModelResponse(parts=[TextPart("好")])

    return FunctionModel(reply)


def _run_once(agent: TutorAgent, seen: list[tuple[str, list[str]]]) -> tuple[str, list[str]]:
    agent.run_sync("你好")
    return seen[-1]


def _tool_returns(messages: list[ModelMessage]) -> list[ToolReturnPart]:
    return [
        part for message in messages for part in message.parts if isinstance(part, ToolReturnPart)
    ]


def test_memory_stays_out_of_the_agent_while_it_is_off(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen: list[tuple[str, list[str]]] = []
    _use_model(monkeypatch, _recording_model(seen))

    instructions, tools = _run_once(build_tutor_agent(_settings()), seen)

    assert MEMORY_HEADING not in instructions
    assert "remember" not in instructions
    assert not {"remember", "forget", "set_profile"} & set(tools)


def test_remembered_notes_reach_the_model(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    store = _store(tmp_path)
    store.add_note("目标院校：本校计算机，数学一")
    seen: list[tuple[str, list[str]]] = []
    _use_model(monkeypatch, _recording_model(seen))
    agent = build_tutor_agent(_settings(memory_enabled=True), store)

    instructions, tools = _run_once(agent, seen)

    assert MEMORY_HEADING in instructions
    assert f"- [#{store.list_notes()[0].id}] 目标院校：本校计算机，数学一" in instructions
    assert "remember" in tools


def test_a_note_added_later_is_used_by_the_same_agent(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = _store(tmp_path)
    seen: list[tuple[str, list[str]]] = []
    _use_model(monkeypatch, _recording_model(seen))
    agent = build_tutor_agent(_settings(memory_enabled=True), store)

    _run_once(agent, seen)
    store.add_note("导数应用题容易漏掉定义域")
    instructions, _ = _run_once(agent, seen)

    assert "导数应用题容易漏掉定义域" in instructions


def test_the_remember_tool_stores_a_note(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    store = _store(tmp_path)

    def reply(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        if _tool_returns(messages):
            return ModelResponse(parts=[TextPart("记住了")])
        return ModelResponse(parts=[ToolCallPart("remember", {"text": "常错极限的复合运算"})])

    _use_model(monkeypatch, FunctionModel(reply))
    agent = build_tutor_agent(_settings(memory_enabled=True), store)

    result = agent.run_sync("我不太会极限的复合运算")

    assert result.output == "记住了"
    assert [note.text for note in store.list_notes()] == ["常错极限的复合运算"]


def _remember_then_answer(text: str) -> FunctionModel:
    def reply(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        if len(messages) == 1:
            return ModelResponse(parts=[ToolCallPart("remember", {"text": text})])
        return ModelResponse(parts=[TextPart("照常回答")])

    return FunctionModel(reply)


def test_a_bad_note_makes_the_model_retry_instead_of_failing_the_chat(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = _store(tmp_path)
    _use_model(monkeypatch, _remember_then_answer("x" * (MAX_NOTE_CHARS + 1)))
    agent = build_tutor_agent(_settings(memory_enabled=True), store)

    assert agent.run_sync("你好").output == "照常回答"
    assert store.list_notes() == []


def test_a_memory_write_failure_does_not_drop_the_chat(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = _store(tmp_path)

    def broken(text: str, kind: str, replaces: int | None) -> Note:
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr(store, "add_note", broken)
    _use_model(monkeypatch, _remember_then_answer("目标院校：本校计算机"))
    agent = build_tutor_agent(_settings(memory_enabled=True), store)

    assert agent.run_sync("你好").output == "照常回答"


# ---- 接口 ----


def _client(tmp_path: Path, **overrides: object) -> TestClient:
    settings = Settings(memory_path=tmp_path / "memory.db", **overrides)  # type: ignore[arg-type]
    return TestClient(create_app(settings))


def _events(body: str) -> list[dict[str, Any]]:
    return [
        json.loads(line.removeprefix("data: "))
        for line in body.splitlines()
        if line.startswith("data: ") and line != "data: [DONE]"
    ]


def _chat_body(text: str) -> dict[str, object]:
    return {
        "id": "chat-1",
        "trigger": "submit-message",
        "messages": [{"id": "m1", "role": "user", "parts": [{"type": "text", "text": text}]}],
    }


def test_memory_endpoints_require_the_token(tmp_path: Path) -> None:
    client = _client(tmp_path, memory_enabled=True, access_token="secret")

    assert client.get("/memory").status_code == 401
    assert client.post("/memory", json={"text": "记住这个"}).status_code == 401
    assert client.delete("/memory/1").status_code == 401
    assert client.delete("/memory").status_code == 401

    auth = {"Authorization": "Bearer secret"}
    assert client.get("/memory", headers=auth).status_code == 200


def test_notes_can_be_added_listed_and_deleted(tmp_path: Path) -> None:
    client = _client(tmp_path, memory_enabled=True)

    assert client.get("/memory").json() == {"notes": []}
    created = client.post("/memory", json={"text": "目标院校：本校计算机"})
    assert created.status_code == 200
    note = created.json()
    assert note["text"] == "目标院校：本校计算机"
    assert isinstance(note["id"], int)

    assert client.get("/memory").json() == {"notes": [note]}

    assert client.delete(f"/memory/{note['id']}").status_code == 204
    assert client.get("/memory").json() == {"notes": []}
    assert client.delete(f"/memory/{note['id']}").status_code == 404


def test_notes_carry_a_kind_over_the_api(tmp_path: Path) -> None:
    client = _client(tmp_path, memory_enabled=True)

    plain = client.post("/memory", json={"text": "甲"}).json()
    habit = client.post("/memory", json={"text": "乙", "kind": "habit"}).json()

    assert (plain["kind"], habit["kind"]) == ("other", "habit")
    assert client.post("/memory", json={"text": "丙", "kind": "mood"}).status_code == 422
    assert client.get("/memory").json() == {"notes": [plain, habit]}


def test_a_note_can_be_edited_over_the_api(tmp_path: Path) -> None:
    client = _client(tmp_path, memory_enabled=True)
    first = client.post("/memory", json={"text": "甲", "kind": "habit"}).json()
    second = client.post("/memory", json={"text": "乙"}).json()

    edited = client.patch(f"/memory/{first['id']}", json={"text": "甲改"})
    assert edited.status_code == 200
    assert (edited.json()["text"], edited.json()["kind"]) == ("甲改", "habit")
    retyped = client.patch(f"/memory/{first['id']}", json={"text": "甲改", "kind": "confusion"})
    assert retyped.json()["kind"] == "confusion"

    assert client.patch("/memory/999", json={"text": "x"}).status_code == 404
    assert client.patch(f"/memory/{first['id']}", json={"text": "乙"}).status_code == 422
    assert client.patch(f"/memory/{first['id']}", json={"text": ""}).status_code == 422
    assert client.patch(f"/memory/{first['id']}", json={"text": "  "}).status_code == 422
    assert client.get("/memory").json()["notes"][1] == second


def test_clearing_all_notes(tmp_path: Path) -> None:
    client = _client(tmp_path, memory_enabled=True)
    client.post("/memory", json={"text": "第一条"})
    client.post("/memory", json={"text": "第二条"})

    assert client.delete("/memory").status_code == 204
    assert client.get("/memory").json() == {"notes": []}


def test_memory_routes_do_not_block_the_event_loop(tmp_path: Path) -> None:
    app = create_app(Settings(memory_enabled=True, memory_path=tmp_path / "memory.db"))
    memory = app.state.services.memory
    assert memory is not None
    on_loop: list[str] = []

    def watch(name: str) -> None:
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            return
        on_loop.append(name)

    for name in ("list_notes", "add_note", "update_note", "delete_note", "clear"):
        original = getattr(memory, name)

        def wrapped(*args: Any, _name: str = name, _original: Any = original) -> Any:
            watch(_name)
            return _original(*args)

        setattr(memory, name, wrapped)

    client = TestClient(app)
    client.get("/memory")
    note = client.post("/memory", json={"text": "第一条"}).json()
    client.patch(f"/memory/{note['id']}", json={"text": "第一条改"})
    client.delete(f"/memory/{note['id']}")
    client.delete("/memory")

    assert on_loop == []


def test_blank_notes_are_rejected(tmp_path: Path) -> None:
    client = _client(tmp_path, memory_enabled=True)

    assert client.post("/memory", json={"text": ""}).status_code == 422
    assert client.post("/memory", json={"text": "   "}).status_code == 422
    assert client.post("/memory", json={"text": "x" * (MAX_NOTE_CHARS + 1)}).status_code == 422


def test_memory_endpoints_say_501_when_memory_is_off(tmp_path: Path) -> None:
    client = _client(tmp_path)

    assert client.get("/memory").status_code == 501
    assert client.post("/memory", json={"text": "记住这个"}).status_code == 501
    assert client.delete("/memory").status_code == 501
    assert client.delete("/memory/1").status_code == 501
    assert client.patch("/memory/1", json={"text": "x"}).status_code == 501


def test_a_chat_can_remember_and_the_next_turn_sees_it(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: list[tuple[str, list[str]]] = []

    async def respond(
        messages: list[ModelMessage], info: AgentInfo
    ) -> AsyncIterator[str | DeltaToolCalls]:
        seen.append((info.instructions or "", [tool.name for tool in info.function_tools]))
        if _tool_returns(messages):
            yield "记住了"
        else:
            yield {0: DeltaToolCall(name="remember", json_args='{"text": "目标院校：本校计算机"}')}

    _use_model(monkeypatch, FunctionModel(stream_function=respond))
    app = create_app(
        Settings(llm_model="mock", memory_enabled=True, memory_path=tmp_path / "memory.db")
    )
    client = TestClient(app)

    first = client.post("/chat", json=_chat_body("我想考本校计算机"))
    assert first.status_code == 200
    assert "记住了" in "".join(
        str(event["delta"]) for event in _events(first.text) if event["type"] == "text-delta"
    )
    memory = app.state.services.memory
    assert memory is not None
    assert [note.text for note in memory.list_notes()] == ["目标院校：本校计算机"]

    second = client.post("/chat", json=_chat_body("那数学怎么复习"))
    assert second.status_code == 200
    # 记忆在下一次请求的提示词里，同一个对话不用重建 agent。
    assert "目标院校：本校计算机" in seen[-1][0]


def test_a_memory_read_failure_does_not_drop_the_chat(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """记忆文件读不出来时按没有记忆处理，提问本身照常回答。"""

    def reply(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        assert MEMORY_HEADING not in (info.instructions or "")
        return ModelResponse(parts=[TextPart("照常回答")])

    _use_model(monkeypatch, FunctionModel(reply))
    settings = Settings(memory_enabled=True, memory_path=tmp_path / "memory.db")
    store = MemoryStore(settings.memory_path)  # type: ignore[arg-type]

    def broken() -> list[Note]:
        raise OSError("磁盘满了")

    monkeypatch.setattr(store, "list_notes", broken)
    agent = build_tutor_agent(settings, store)

    assert agent.run_sync("你好").output == "照常回答"
