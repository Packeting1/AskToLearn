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

    assert [b.text for b in store.search("极限")[0]] == ["极限存在的条件", "乙", "甲"]
    assert [b.text for b in store.search()[0]] == ["无关", "极限存在的条件", "乙", "甲"]


def test_search_treats_wildcards_literally(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.add("增长 50% 以上")
    store.add("别的内容")

    assert [b.text for b in store.search("%")[0]] == ["增长 50% 以上"]
    assert store.search("_")[0] == []


def test_pages_go_newest_first_without_overlap(tmp_path: Path) -> None:
    store = _store(tmp_path)
    for number in range(7):
        store.add(f"第 {number} 条")

    first, first_total = store.search(limit=3, offset=0)
    second, second_total = store.search(limit=3, offset=3)
    last, last_total = store.search(limit=3, offset=6)
    beyond, beyond_total = store.search(limit=3, offset=9)

    assert (first_total, second_total, last_total, beyond_total) == (7, 7, 7, 7)
    assert [[b.text for b in page] for page in (first, second, last)] == [
        ["第 6 条", "第 5 条", "第 4 条"],
        ["第 3 条", "第 2 条", "第 1 条"],
        ["第 0 条"],
    ]
    assert beyond == []


def test_the_page_is_at_most_max_limit(tmp_path: Path) -> None:
    store = _store(tmp_path)
    for number in range(notebook.MAX_LIMIT + 5):
        store.add(f"第 {number} 条")

    page, total = store.search(limit=notebook.MAX_LIMIT + 50)

    assert len(page) == notebook.MAX_LIMIT
    assert total == notebook.MAX_LIMIT + 5


def test_the_total_ignores_paging_but_not_the_query(tmp_path: Path) -> None:
    store = _store(tmp_path)
    for number in range(5):
        store.add(f"极限 {number}")
    store.add("洛必达")

    page, total = store.search("极限", limit=2, offset=0)

    assert len(page) == 2
    assert total == 5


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
    assert store.search()[0] == []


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

    assert client.get("/notebook", params={"q": "极限"}).json() == {
        "items": [item],
        "total": 1,
        "has_more": False,
    }
    assert client.get("/notebook", params={"q": "没有"}).json() == {
        "items": [],
        "total": 0,
        "has_more": False,
    }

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
    assert client.get("/notebook").json() == {"items": [], "total": 0, "has_more": False}


def test_the_list_is_paged_and_keeps_the_old_fields(tmp_path: Path) -> None:
    client = _client(tmp_path)
    for number in range(5):
        client.post("/notebook", json={"text": f"摘录{number}"})

    first = client.get("/notebook", params={"limit": 2}).json()
    second = client.get("/notebook", params={"limit": 2, "offset": 2}).json()

    # 老客户端只认 items，这一项照旧在。
    assert [item["text"] for item in first["items"]] == ["摘录4", "摘录3"]
    assert (first["total"], first["has_more"]) == (5, True)
    assert [item["text"] for item in second["items"]] == ["摘录2", "摘录1"]
    assert second["has_more"] is True


def test_the_last_page_says_there_is_no_more(tmp_path: Path) -> None:
    client = _client(tmp_path)
    for number in range(3):
        client.post("/notebook", json={"text": f"摘录{number}"})

    response = client.get("/notebook", params={"limit": 2, "offset": 2}).json()

    assert [item["text"] for item in response["items"]] == ["摘录0"]
    assert (response["total"], response["has_more"]) == (3, False)
    assert client.get("/notebook", params={"offset": 99}).json() == {
        "items": [],
        "total": 3,
        "has_more": False,
    }


def test_the_total_counts_the_query_not_the_page(tmp_path: Path) -> None:
    client = _client(tmp_path)
    for number in range(4):
        client.post("/notebook", json={"text": f"极限 {number}"})
    client.post("/notebook", json={"text": "洛必达"})

    found = client.get("/notebook", params={"q": "极限", "limit": 2}).json()

    assert len(found["items"]) == 2
    assert (found["total"], found["has_more"]) == (4, True)


def test_the_total_follows_add_and_delete(tmp_path: Path) -> None:
    client = _client(tmp_path)
    created = client.post("/notebook", json={"text": "a"}).json()
    client.post("/notebook", json={"text": "b"})

    assert client.get("/notebook").json()["total"] == 2
    assert client.delete(f"/notebook/{created['id']}").status_code == 204
    after = client.get("/notebook").json()
    assert [item["text"] for item in after["items"]] == ["b"]
    assert (after["total"], after["has_more"]) == (1, False)


@pytest.mark.parametrize(
    "params",
    [
        {"limit": 0},
        {"limit": -1},
        {"limit": notebook.MAX_LIMIT + 1},
        {"offset": -1},
        {"limit": "x"},
        {"offset": "x"},
    ],
)
def test_paging_parameters_are_422(tmp_path: Path, params: dict[str, int | str]) -> None:
    assert _client(tmp_path).get("/notebook", params=params).status_code == 422


def test_paging_defaults_and_limits_are_accepted(tmp_path: Path) -> None:
    client = _client(tmp_path)

    assert client.get("/notebook", params={"limit": 1, "offset": 0}).status_code == 200
    assert client.get("/notebook", params={"limit": notebook.MAX_LIMIT}).status_code == 200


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
