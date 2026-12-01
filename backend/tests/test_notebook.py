"""笔记本：存储（去重、搜索、上限）和接口。"""

from pathlib import Path
from typing import cast

import pytest
from fastapi.testclient import TestClient

from asktolearn.app import create_app
from asktolearn.config import Settings
from asktolearn.runtime import Services
from asktolearn.services import notebook
from asktolearn.services.notebook import NotebookFull, NotebookStore


def _store(tmp_path: Path) -> NotebookStore:
    return NotebookStore(tmp_path / "memory.db")


def test_the_same_text_in_the_same_conversation_is_one_item(tmp_path: Path) -> None:
    store = _store(tmp_path)

    first, created = store.add("洛必达法则", conversation_id="c1", title="极限")
    again, created_again = store.add("洛必达法则", conversation_id="c1", title="极限")
    other, created_other = store.add("洛必达法则", conversation_id="c2")
    loose, created_loose = store.add("洛必达法则")

    assert (created, created_again, created_other, created_loose) == (True, False, True, True)
    assert again == first
    assert len({first.id, other.id, loose.id}) == 3
    assert loose.conversation_id is None


def test_search_matches_text_note_and_title_newest_first(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.add("甲", "关于极限", conversation_id="c")
    store.add("乙", conversation_id="c", title="极限的定义")
    store.add("极限存在的条件")
    store.add("无关")

    assert [b.text for b in store.search("极限")] == ["极限存在的条件", "乙", "甲"]
    assert [b.text for b in store.search()] == ["无关", "极限存在的条件", "乙", "甲"]


def test_search_treats_wildcards_literally(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.add("增长 50% 以上")
    store.add("别的内容")

    assert [b.text for b in store.search("%")] == ["增长 50% 以上"]
    assert store.search("_") == []


def test_the_list_is_capped_at_200(tmp_path: Path) -> None:
    store = _store(tmp_path)
    for number in range(notebook.LIST_LIMIT + 5):
        store.add(f"第 {number} 条")

    assert len(store.search()) == notebook.LIST_LIMIT


def test_a_full_notebook_refuses_new_items_but_still_returns_known_ones(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(notebook, "MAX_ITEMS", 2)
    store = _store(tmp_path)
    store.add("一")
    store.add("二")

    with pytest.raises(NotebookFull):
        store.add("三")
    assert store.add("二")[1] is False


def test_set_note_and_delete(tmp_path: Path) -> None:
    store = _store(tmp_path)
    item, _ = store.add("甲")

    updated = store.set_note(item.id, "批注")
    assert updated is not None and updated.note == "批注"
    assert store.set_note(99, "x") is None
    assert store.delete(item.id) is True
    assert store.delete(item.id) is False
    store.add("乙")
    store.clear()
    assert store.search() == []


# ---- 接口 ----


def _client(tmp_path: Path, **overrides: object) -> TestClient:
    settings = Settings(memory_enabled=True, memory_path=tmp_path / "memory.db", **overrides)  # type: ignore[arg-type]
    return TestClient(create_app(settings))


SOURCE = {"conversation_id": "c1", "message_id": "m1", "title": "极限"}


def test_endpoints_require_the_token(tmp_path: Path) -> None:
    client = _client(tmp_path, access_token="secret")

    assert client.get("/notebook").status_code == 401
    assert client.post("/notebook", json={"text": "x"}).status_code == 401
    assert client.delete("/notebook").status_code == 401
    assert client.get("/notebook", headers={"Authorization": "Bearer secret"}).status_code == 200


def test_endpoints_say_501_when_memory_is_off(tmp_path: Path) -> None:
    client = TestClient(create_app(Settings(memory_path=tmp_path / "memory.db")))

    assert client.get("/notebook").status_code == 501
    assert client.post("/notebook", json={"text": "x"}).status_code == 501
    assert client.patch("/notebook/1", json={"note": "x"}).status_code == 501
    assert client.delete("/notebook/1").status_code == 501
    assert client.delete("/notebook").status_code == 501


def test_add_list_patch_delete_round_trip(tmp_path: Path) -> None:
    client = _client(tmp_path)

    created = client.post("/notebook", json={"text": "洛必达", "note": "常考", "source": SOURCE})
    assert created.status_code == 201
    item = created.json()
    assert item["source"] == SOURCE
    assert (item["text"], item["note"]) == ("洛必达", "常考")

    again = client.post("/notebook", json={"text": "洛必达", "source": SOURCE})
    assert again.status_code == 200
    assert again.json() == item

    assert client.get("/notebook", params={"q": "极限"}).json() == {"items": [item]}
    assert client.get("/notebook", params={"q": "没有"}).json() == {"items": []}

    patched = client.patch(f"/notebook/{item['id']}", json={"note": ""})
    assert patched.json()["note"] == ""
    assert client.delete(f"/notebook/{item['id']}").status_code == 204
    assert client.delete(f"/notebook/{item['id']}").status_code == 404
    assert client.patch(f"/notebook/{item['id']}", json={"note": "x"}).status_code == 404


def test_an_item_without_a_source_has_a_null_source(tmp_path: Path) -> None:
    client = _client(tmp_path)

    assert client.post("/notebook", json={"text": "x"}).json()["source"] is None


def test_clearing_removes_everything(tmp_path: Path) -> None:
    client = _client(tmp_path)
    client.post("/notebook", json={"text": "a"})
    client.post("/notebook", json={"text": "b"})

    assert client.delete("/notebook").status_code == 204
    assert client.get("/notebook").json() == {"items": []}


@pytest.mark.parametrize(
    "body",
    [
        {"text": ""},
        {"text": "x" * (notebook.MAX_TEXT_CHARS + 1)},
        {"text": "x", "note": "x" * (notebook.MAX_NOTE_CHARS + 1)},
        {"text": "x", "source": {"conversation_id": "c", "title": "x" * 101}},
        {"text": "x", "source": {"conversation_id": ""}},
    ],
)
def test_invalid_items_are_422(tmp_path: Path, body: dict[str, object]) -> None:
    assert _client(tmp_path).post("/notebook", json=body).status_code == 422


def test_a_full_notebook_is_409(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(notebook, "MAX_ITEMS", 1)
    client = _client(tmp_path)
    client.post("/notebook", json={"text": "a"})

    response = client.post("/notebook", json={"text": "b"})

    assert response.status_code == 409
    assert "满了" in response.json()["detail"]


def test_services_expose_the_store(tmp_path: Path) -> None:
    services = cast(Services, _client(tmp_path).app.state.services)  # type: ignore[attr-defined]
    assert services.notebook is not None
