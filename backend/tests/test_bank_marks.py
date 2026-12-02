"""题目标记：收藏 / 不确定，一题一个，清空即删；筛选和题号条都按它取。"""

from pathlib import Path

from fastapi.testclient import TestClient

from asktolearn.app import create_app
from asktolearn.bank.models import ImportedPaper, ImportedQuestion, ImportedSection
from asktolearn.bank.store import BankStore
from asktolearn.config import OFFLINE_MODEL, Settings


def _question(number: int, topic: str = "加法") -> ImportedQuestion:
    return ImportedQuestion(
        number=number,
        kind="choice",
        stem=f"第 {number} 题题干",
        options=("甲", "乙"),
        answer={"choices": [0]},
        score=2.0,
        topic=topic,
    )


def _seed(tmp_path: Path) -> None:
    store = BankStore(tmp_path / "bank.db", tmp_path / "assets", tmp_path / "report.json")
    store.save_paper(
        ImportedPaper(
            subject="math2",
            year=2016,
            title="2016 数学二",
            score_total=6.0,
            duration_min=180,
            source="fixture",
            sections=(
                ImportedSection(
                    title="一、选择题",
                    kind="choice",
                    score=6.0,
                    questions=(_question(1), _question(2), _question(3, "极限")),
                ),
            ),
        )
    )


def _client(tmp_path: Path, **overrides: object) -> TestClient:
    _seed(tmp_path)
    settings = Settings(
        llm_model=OFFLINE_MODEL,
        bank_path=tmp_path / "bank.db",
        bank_assets=tmp_path / "assets",
        bank_report=tmp_path / "report.json",
        **overrides,  # type: ignore[arg-type]
    )
    return TestClient(create_app(settings))


def test_a_mark_is_put_read_and_cleared(tmp_path: Path) -> None:
    client = _client(tmp_path)

    assert client.get("/bank/marks").json() == {"marks": []}
    assert client.put("/bank/marks/math2-2016-1", json={"kind": "star"}).json() == {
        "question_id": "math2-2016-1",
        "kind": "star",
        "note": None,
    }
    assert client.get("/bank/marks").json() == {
        "marks": [{"question_id": "math2-2016-1", "kind": "star", "note": None}]
    }

    # 一题一个标记：改成「不确定」是覆盖，不是再加一条。
    client.put("/bank/marks/math2-2016-1", json={"kind": "unsure", "note": "公式记不准"})
    marks = client.get("/bank/marks").json()["marks"]
    assert [(mark["question_id"], mark["kind"], mark["note"]) for mark in marks] == [
        ("math2-2016-1", "unsure", "公式记不准")
    ]

    assert client.put("/bank/marks/math2-2016-1", json={"kind": None}).json() == {
        "question_id": "math2-2016-1",
        "kind": None,
        "note": None,
    }
    assert client.get("/bank/marks").json() == {"marks": []}


def test_marks_can_be_filtered_by_kind_and_subject(tmp_path: Path) -> None:
    client = _client(tmp_path)
    client.put("/bank/marks/math2-2016-1", json={"kind": "star"})
    client.put("/bank/marks/math2-2016-2", json={"kind": "unsure"})

    stars = client.get("/bank/marks", params={"kind": "star"}).json()["marks"]
    assert [mark["question_id"] for mark in stars] == ["math2-2016-1"]
    unsure = client.get("/bank/marks", params={"kind": "unsure"}).json()["marks"]
    assert [mark["question_id"] for mark in unsure] == ["math2-2016-2"]
    # 别的科目没有标记。
    assert client.get("/bank/marks", params={"subject": "politics"}).json()["marks"] == []
    # 未知科目是 422，和别的接口一致。
    assert client.get("/bank/marks", params={"subject": "english"}).status_code == 422


def test_the_question_list_can_filter_by_mark(tmp_path: Path) -> None:
    client = _client(tmp_path)
    client.put("/bank/marks/math2-2016-2", json={"kind": "unsure"})

    body = client.get("/bank/questions", params={"subject": "math2", "mark": "unsure"}).json()

    assert body["total"] == 1
    assert [question["id"] for question in body["questions"]] == ["math2-2016-2"]
    assert client.get("/bank/questions", params={"mark": "star"}).json()["total"] == 0
    assert client.get("/bank/questions", params={"mark": "later"}).status_code == 422


def test_marking_an_unknown_question_is_404(tmp_path: Path) -> None:
    client = _client(tmp_path)

    assert client.put("/bank/marks/math2-1999-1", json={"kind": "star"}).status_code == 404


def test_marks_need_the_token_and_a_bank(tmp_path: Path) -> None:
    secured = _client(tmp_path, access_token="secret")
    assert secured.get("/bank/marks").status_code == 401
    assert secured.put("/bank/marks/math2-2016-1", json={"kind": "star"}).status_code == 401

    empty = TestClient(
        create_app(
            Settings(
                llm_model=OFFLINE_MODEL,
                bank_path=tmp_path / "missing.db",
                bank_assets=tmp_path / "assets",
            )
        )
    )
    assert empty.get("/bank/marks").status_code == 404
    assert empty.put("/bank/marks/math2-2016-1", json={"kind": "star"}).status_code == 404


def test_a_retired_question_does_not_show_up_in_the_marks(tmp_path: Path) -> None:
    client = _client(tmp_path)
    client.put("/bank/marks/math2-2016-3", json={"kind": "star"})

    client.patch("/bank/questions/math2-2016-3", json={"retired": True})

    assert client.get("/bank/marks").json() == {"marks": []}
