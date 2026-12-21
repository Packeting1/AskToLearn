"""题库接口：列表不带答案、作答判分与幂等、统计、校对、素材和 404。"""

import json
import sqlite3
from pathlib import Path

from fastapi.testclient import TestClient

from asktolearn.app import create_app
from asktolearn.bank.models import ImportedPaper, ImportedQuestion, ImportedSection
from asktolearn.bank.store import BankStore
from asktolearn.config import OFFLINE_MODEL, Settings

ASSET_NAME = "math2/2016/1-fig.png"


def _question(
    number: int,
    kind: str,
    *,
    options: tuple[str, ...] = (),
    answer: dict[str, object] | None = None,
    score: float = 5.0,
    topic: str = "加法",
    tags: tuple[str, ...] = ("加法", "数学二"),
    images: tuple[str, ...] = (),
    verify: str = "single_source",
) -> ImportedQuestion:
    return ImportedQuestion(
        number=number,
        kind=kind,
        stem=f"第 {number} 题题干",
        options=options,
        answer=answer or {},
        score=score,
        topic=topic,
        tags=tags,
        images=images,
        verify=verify,
    )


def _paper(
    subject: str,
    year: int,
    questions: list[ImportedQuestion],
    kind: str,
    *,
    title: str = "fixture",
) -> ImportedPaper:
    return ImportedPaper(
        subject=subject,
        year=year,
        title=title,
        score_total=sum(question.score or 0 for question in questions),
        duration_min=180,
        source="fixture",
        sections=(
            ImportedSection(
                title="一、选择题",
                kind=kind,
                score=sum(question.score or 0 for question in questions),
                questions=tuple(questions),
            ),
        ),
    )


def _seed(tmp_path: Path) -> None:
    assets = tmp_path / "bank-assets"
    target = assets / ASSET_NAME
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(b"png-bytes")
    store = BankStore(tmp_path / "bank.db", assets, tmp_path / "bank-report.json")
    store.save_paper(
        _paper(
            "math2",
            2016,
            [
                _question(
                    1,
                    "choice",
                    options=("1", "2", "3", "4"),
                    answer={"choices": [1]},
                    images=(ASSET_NAME,),
                ),
                _question(2, "solution", answer={"text": "参考答案"}, score=12.0, topic="证明"),
            ],
            "choice",
            title="2016 数学二",
        )
    )
    store.save_paper(
        _paper(
            "politics",
            2016,
            [
                _question(
                    3,
                    "multiple",
                    options=("甲", "乙", "丙", "丁"),
                    answer={"choices": [0, 2]},
                    score=2.0,
                    topic="多选",
                    tags=("多选", "政治"),
                ),
                _question(
                    4,
                    "single",
                    options=("甲", "乙"),
                    topic="缺答案",
                    tags=("缺答案", "政治"),
                    verify="missing_answer",
                ),
                _question(
                    34,
                    "analysis",
                    answer={"text": "分析题参考答案"},
                    score=10.0,
                    topic="分析",
                    tags=("分析", "政治"),
                ),
            ],
            "single",
            title="2016 政治",
        )
    )
    (tmp_path / "bank-report.json").write_text(
        json.dumps({"totals": {"papers": 2, "questions": 5}, "papers": [], "warnings": []}),
        encoding="utf-8",
    )


def _client(tmp_path: Path, **overrides: object) -> TestClient:
    settings = Settings(
        llm_model=OFFLINE_MODEL,
        bank_path=tmp_path / "bank.db",
        bank_assets=tmp_path / "bank-assets",
        bank_report=tmp_path / "bank-report.json",
        **overrides,  # type: ignore[arg-type]
    )
    return TestClient(create_app(settings))


def test_endpoints_need_the_bank(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    assert client.get("/bank/papers").status_code == 200
    assert client.get(BANK_ASSET_PATH).status_code == 200
    missing = TestClient(create_app(Settings(llm_model=OFFLINE_MODEL, bank_path=None)))
    assert missing.get("/bank/papers").status_code == 404


def test_a_missing_bank_is_404_not_500(tmp_path: Path) -> None:
    client = _client(tmp_path)

    for path in ("/bank/papers", "/bank/questions", "/bank/stats", "/bank/report"):
        response = client.get(path)
        assert response.status_code == 404, path
        assert (
            "还没有导入题库" in response.json()["detail"] or "导入过" in response.json()["detail"]
        )
    assert (
        client.post("/bank/attempts", json={"question_id": "x", "attempt_id": "a"}).status_code
        == 404
    )
    capabilities = client.get("/capabilities").json()
    assert capabilities["bank"] is False


def test_capabilities_report_a_ready_bank(tmp_path: Path) -> None:
    _seed(tmp_path)

    assert _client(tmp_path).get("/capabilities").json()["bank"] is True


def test_papers_and_paper_detail_never_include_answers(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    papers = client.get("/bank/papers").json()["papers"]
    assert [(paper["id"], paper["questions"]) for paper in papers] == [
        ("math2-2016", 2),
        ("politics-2016", 3),
    ]

    detail = client.get("/bank/papers/math2-2016").json()
    assert detail["paper"]["title"] == "2016 数学二"
    (section,) = detail["sections"]
    assert [question["number"] for question in section["questions"]] == [1, 2]
    for question in section["questions"]:
        assert not {"answer", "explanation", "solution", "source"} & set(question)
        assert {"stem", "options", "topic", "verify"} <= set(question)
    assert client.get("/bank/papers/nope").status_code == 404


def test_question_filters_and_pagination(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    everything = client.get("/bank/questions").json()
    assert everything["total"] == 5
    assert len(everything["questions"]) == 5

    politics = client.get("/bank/questions", params={"subject": "politics"}).json()
    assert [question["id"] for question in politics["questions"]] == [
        "politics-2016-3",
        "politics-2016-4",
        "politics-2016-34",
    ]
    kinds = client.get("/bank/questions", params={"kind": "solution"}).json()
    assert [question["id"] for question in kinds["questions"]] == ["math2-2016-2"]
    topics = client.get("/bank/questions", params={"topic": "多选"}).json()
    assert [question["number"] for question in topics["questions"]] == [3]
    searched = client.get("/bank/questions", params={"q": "第 3 题"}).json()
    assert [question["number"] for question in searched["questions"]] == [3]
    page = client.get("/bank/questions", params={"limit": 2, "offset": 4}).json()
    assert page["total"] == 5 and len(page["questions"]) == 1


def test_a_single_question_comes_with_its_section_and_no_answer(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    response = client.get("/bank/questions/politics-2016-3")

    assert response.status_code == 200
    body = response.json()
    assert body["question"]["id"] == "politics-2016-3"
    assert not {"answer", "explanation", "solution", "source"} & set(body["question"])
    assert body["section"]["id"] == body["question"]["section_id"]
    assert body["section"]["questions"] == []
    assert client.get("/bank/questions/nope").status_code == 404


def _attempt(client: TestClient, body: dict[str, object]) -> dict[str, object]:
    response = client.post("/bank/attempts", json=body)
    assert response.status_code == 200, response.text
    return response.json()


def test_single_choice_is_judged_on_the_server(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    right = _attempt(client, {"question_id": "math2-2016-1", "attempt_id": "a1", "choice": 1})
    assert right["correct"] is True
    assert right["answer"] == {"choices": [1]}
    assert right["concept"] == "加法"

    wrong = _attempt(client, {"question_id": "math2-2016-1", "attempt_id": "a2", "choice": 0})
    assert wrong["correct"] is False
    assert (
        client.post(
            "/bank/attempts", json={"question_id": "math2-2016-1", "attempt_id": "a3", "choice": 9}
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/bank/attempts", json={"question_id": "nope", "attempt_id": "a4", "choice": 0}
        ).status_code
        == 404
    )


def test_multiple_choice_needs_an_exact_match(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    exact = _attempt(
        client, {"question_id": "politics-2016-3", "attempt_id": "m1", "choice": [2, 0]}
    )
    assert exact["correct"] is True
    partial = _attempt(
        client, {"question_id": "politics-2016-3", "attempt_id": "m2", "choice": [0]}
    )
    assert partial["correct"] is False
    # 单选题选了两个：直接拒绝，不能当成多选判。
    extra = client.post(
        "/bank/attempts",
        json={"question_id": "math2-2016-1", "attempt_id": "m3", "choice": [0, 1]},
    )
    assert extra.status_code == 422


def test_a_question_without_an_answer_cannot_be_judged(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    response = client.post(
        "/bank/attempts",
        json={"question_id": "politics-2016-4", "attempt_id": "x", "choice": 0},
    )

    assert response.status_code == 422
    assert "参考答案" in response.json()["detail"]


def test_text_questions_return_the_reference_answer(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    result = _attempt(
        client,
        {"question_id": "politics-2016-34", "attempt_id": "t1", "text": "我的答案"},
    )
    assert result["correct"] is None
    assert result["answer"] == {"text": "分析题参考答案"}


def test_an_attempt_is_recorded_only_once(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, memory_enabled=True, memory_path=tmp_path / "memory.db")
    body: dict[str, object] = {
        "question_id": "math2-2016-1",
        "attempt_id": "same",
        "choice": 0,
        "elapsed_ms": 1000,
    }

    first = _attempt(client, body)
    second = _attempt(client, body)

    assert first == second
    with sqlite3.connect(tmp_path / "memory.db") as connection:
        assert connection.execute("SELECT attempts, correct FROM concepts").fetchall() == [(1, 0)]
        mistakes = connection.execute(
            "SELECT tool_call_id, question, choice FROM mistakes"
        ).fetchall()
    assert mistakes == [("bank:same", "第 1 题题干", 0)]
    # 题库来的错题能带回题目 id，「再做一遍 / 再批一次」不用按题干搜。
    listed = client.get("/learning/mistakes").json()["mistakes"]
    assert [(item["id"], item["question_id"]) for item in listed] == [("bank:same", "math2-2016-1")]


def test_attempts_still_judge_without_learning_storage(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    result = _attempt(client, {"question_id": "math2-2016-1", "attempt_id": "a1", "choice": 1})

    assert result["correct"] is True
    assert not (tmp_path / "memory.db").exists()


def test_stats_group_by_every_dimension(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    by_year = client.get("/bank/stats", params={"by": "year"}).json()
    assert by_year["total"]["questions"] == 5
    assert by_year["sample"] == {"papers": 2, "questions": 5}
    assert {group["key"]: group["questions"] for group in by_year["groups"]} == {"2016": 5}
    assert by_year["answers"] == [
        {"answer": "AC", "questions": 1},
        {"answer": "B", "questions": 1},
        {"answer": "文本", "questions": 3},
    ]

    by_kind = client.get("/bank/stats", params={"by": "kind"}).json()
    assert {(group["key"], group["questions"]) for group in by_kind["groups"]} == {
        ("choice", 1),
        ("solution", 1),
        ("multiple", 1),
        ("single", 1),
        ("analysis", 1),
    }

    by_tag = client.get("/bank/stats", params={"by": "tag"}).json()
    assert {group["key"]: group["questions"] for group in by_tag["groups"]}["政治"] == 3
    # 一道题有多个标签，按标签分组时不能跟着把合计和答案分布放大。
    assert by_tag["total"]["questions"] == 5
    assert by_tag["sample"] == {"papers": 2, "questions": 5}
    assert by_tag["answers"] == by_year["answers"]

    by_answer = client.get("/bank/stats", params={"by": "answer"}).json()
    assert {group["key"] for group in by_answer["groups"]} == {"AC", "B", "文本"}

    only_politics = client.get("/bank/stats", params={"subject": "politics"}).json()
    assert only_politics["total"]["questions"] == 3
    assert [entry["subject"] for entry in only_politics["coverage"]] == [
        "math2",
        "politics",
    ]


def test_stats_narrow_by_topic_and_report_the_sample(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    by_topic = client.get("/bank/stats", params={"topic": "多选"}).json()
    assert by_topic["topic"] == "多选"
    assert by_topic["total"]["questions"] == 1
    assert by_topic["sample"] == {"papers": 1, "questions": 1}

    # 一门科一道题都没有时不能 500：一行都没有，SUM 返回的是 NULL。
    empty = client.get("/bank/stats", params={"subject": "cs408"}).json()
    assert empty["total"]["questions"] == 0
    assert empty["total"]["text"] == 0
    assert empty["sample"] == {"papers": 0, "questions": 0}


def test_review_lists_answers_and_patch_marks_manual(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    missing = client.get("/bank/review").json()["questions"]
    assert [question["id"] for question in missing] == ["politics-2016-4"]
    assert missing[0]["answer"] == {}

    patched = client.patch("/bank/questions/politics-2016-4", json={"answer": "B"})
    assert patched.status_code == 200
    body = patched.json()
    assert body["answer"] == {"choices": [1]}
    assert body["verify"] == "manual"

    manual = client.get("/bank/review", params={"verify": "manual"}).json()["questions"]
    assert [question["id"] for question in manual] == ["politics-2016-4"]

    assert client.patch("/bank/questions/nope", json={"answer": "A"}).status_code == 404
    bad = client.patch("/bank/questions/math2-2016-1", json={"answer": "Z"})
    assert bad.status_code == 422


def test_patches_are_kept_as_revisions(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    assert client.get("/bank/questions/politics-2016-4/revisions").json()["revisions"] == []

    client.patch("/bank/questions/politics-2016-4", json={"answer": "B"})
    # 值没变（再存一次同样的答案）不算修订。
    client.patch("/bank/questions/politics-2016-4", json={"answer": "B"})
    client.patch("/bank/questions/politics-2016-4", json={"stem": "新的题干"})

    revisions = client.get("/bank/questions/politics-2016-4/revisions").json()["revisions"]
    # 改答案会同时把 verify 从 single_source 改成 manual，这也是修订的一部分。
    assert [item["field"] for item in revisions] == ["answer", "verify", "stem"]
    assert revisions[0]["old"] == "{}"
    assert revisions[0]["new"] == '{"choices": [1]}'
    assert (revisions[1]["old"], revisions[1]["new"]) == ("missing_answer", "manual")
    assert revisions[2]["old"]
    assert revisions[2]["new"] == "新的题干"
    assert client.get("/bank/questions/nope/revisions").status_code == 404


def test_retired_questions_disappear_from_lists_and_stats(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    assert client.patch("/bank/questions/math2-2016-1", json={"retired": True}).status_code == 200

    numbers = [q["number"] for q in client.get("/bank/questions").json()["questions"]]
    assert 1 not in numbers
    detail = client.get("/bank/papers/math2-2016").json()
    assert [q["number"] for q in detail["sections"][0]["questions"]] == [2]
    stats = client.get("/bank/stats").json()
    assert stats["total"]["questions"] == 4
    assert stats["sample"] == {"papers": 2, "questions": 4}


def test_report_and_missing_report(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)
    assert client.get("/bank/report").json()["totals"]["questions"] == 5

    (tmp_path / "bank-report.json").unlink()
    response = client.get("/bank/report")
    assert response.status_code == 404


BANK_ASSET_PATH = "/bank/assets/" + ASSET_NAME


def test_assets_are_served_safely(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    served = client.get(BANK_ASSET_PATH)
    assert served.status_code == 200
    assert served.content == b"png-bytes"
    assert client.get("/bank/assets/math2/2016/nope.png").status_code == 404
    assert client.get("/bank/assets/%2e%2e/%2e%2e/secret.png").status_code == 404

    store = BankStore(tmp_path / "bank.db", tmp_path / "bank-assets")
    assert store.resolve_asset("../bank.db") is None
    assert store.resolve_asset("/etc/passwd") is None
    assert store.resolve_asset("") is None
