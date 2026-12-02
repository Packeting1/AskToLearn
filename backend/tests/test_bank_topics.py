"""考点受控词表：从导入的题算出来、按章分组、随导入和作废重算，以及老库补列。"""

import sqlite3
from pathlib import Path

from fastapi.testclient import TestClient

from asktolearn.app import create_app
from asktolearn.bank.models import ImportedPaper, ImportedQuestion, ImportedSection
from asktolearn.bank.store import BankStore
from asktolearn.config import OFFLINE_MODEL, Settings


def _question(
    number: int,
    *,
    topic: str,
    chapter: str | None = None,
    subject_tags: tuple[str, ...] = ("计算机408",),
) -> ImportedQuestion:
    tags = (topic, *subject_tags) if chapter is None else (topic, chapter, *subject_tags)
    return ImportedQuestion(
        number=number,
        kind="choice",
        stem=f"第 {number} 题题干",
        options=("甲", "乙"),
        answer={"choices": [0]},
        score=2.0,
        topic=topic,
        chapter=chapter,
        tags=tags,
        verify="ok",
    )


def _paper(subject: str, year: int, questions: list[ImportedQuestion]) -> ImportedPaper:
    return ImportedPaper(
        subject=subject,
        year=year,
        title=f"{year} {subject}",
        score_total=sum(question.score or 0 for question in questions),
        duration_min=180,
        source="fixture",
        sections=(
            ImportedSection(
                title="一、单项选择题",
                kind="choice",
                score=sum(question.score or 0 for question in questions),
                questions=tuple(questions),
            ),
        ),
    )


def _seed(tmp_path: Path) -> BankStore:
    store = BankStore(tmp_path / "bank.db", tmp_path / "assets", tmp_path / "report.json")
    store.save_paper(
        _paper(
            "cs408",
            2016,
            [
                _question(1, topic="链表", chapter="线性表"),
                _question(2, topic="线性表的基本操作", chapter="线性表"),
                _question(3, topic="进程调度", chapter="操作系统"),
            ],
        )
    )
    store.save_paper(_paper("english2", 2016, [_question(1, topic="阅读理解")]))
    return store


def test_the_vocabulary_comes_from_the_imported_questions(tmp_path: Path) -> None:
    store = _seed(tmp_path)

    chapters = store.topics("cs408")

    assert [chapter.chapter for chapter in chapters] == sorted(
        chapter.chapter for chapter in chapters
    )
    by_chapter = {chapter.chapter: chapter.topics for chapter in chapters}
    # 章内按题数降序、题数一样按名字排。
    assert [(item.topic, item.questions) for item in by_chapter["线性表"]] == [
        ("线性表的基本操作", 1),
        ("链表", 1),
    ]
    assert [(item.topic, item.questions) for item in by_chapter["操作系统"]] == [("进程调度", 1)]


def test_a_subject_without_chapters_is_flat(tmp_path: Path) -> None:
    store = _seed(tmp_path)

    (chapter,) = store.topics("english2")

    assert chapter.chapter == ""
    assert [(item.topic, item.questions) for item in chapter.topics] == [("阅读理解", 1)]


def test_an_unknown_subject_has_an_empty_vocabulary(tmp_path: Path) -> None:
    assert _seed(tmp_path).topics("math2") == []


def test_reimporting_and_retiring_questions_recount_the_vocabulary(tmp_path: Path) -> None:
    store = _seed(tmp_path)
    store.patch("cs408-2016-3", retired=True)

    # 唯一一道「操作系统」的题作废了，这一章也就不该留在词表里。
    assert [chapter.chapter for chapter in store.topics("cs408")] == ["线性表"]

    # 重新导入同一份卷子：作废标记保留，词表也不把它数回来。
    store.save_paper(
        _paper(
            "cs408",
            2016,
            [
                _question(1, topic="链表", chapter="线性表"),
                _question(2, topic="线性表的基本操作", chapter="线性表"),
                _question(3, topic="进程调度", chapter="操作系统"),
            ],
        )
    )
    assert [chapter.chapter for chapter in store.topics("cs408")] == ["线性表"]


def test_questions_missing_from_a_reimport_are_retired(tmp_path: Path) -> None:
    store = _seed(tmp_path)

    # 来源里删掉（或解析失败）第 3 题后再导一次：旧行要藏起来，不能留在统计和搜索里。
    store.save_paper(
        _paper(
            "cs408",
            2016,
            [
                _question(1, topic="链表", chapter="线性表"),
                _question(2, topic="线性表的基本操作", chapter="线性表"),
            ],
        )
    )

    questions, total = store.questions(subject="cs408", year=2016)
    assert total == 2
    assert "cs408-2016-3" not in [question.id for question in questions]
    stale = store.question("cs408-2016-3")
    assert stale is not None and stale.retired is True
    assert [chapter.chapter for chapter in store.topics("cs408")] == ["线性表"]


def test_a_manual_question_survives_a_reimport_that_drops_it(tmp_path: Path) -> None:
    store = _seed(tmp_path)
    store.patch("cs408-2016-3", answer={"choices": [1]})

    store.save_paper(_paper("cs408", 2016, [_question(1, topic="链表", chapter="线性表")]))

    kept = store.question("cs408-2016-3")
    assert kept is not None and kept.retired is False and kept.verify == "manual"


def test_an_old_bank_gains_the_chapter_column(tmp_path: Path) -> None:
    path = tmp_path / "bank.db"
    store = _seed(tmp_path)
    assert store.ready() is True
    # 模拟导入过一份老库：questions 没有 chapter 列，也还没有词表。
    with sqlite3.connect(path) as connection:
        connection.execute("ALTER TABLE questions DROP COLUMN chapter")
        connection.execute("DELETE FROM topics")

    reopened = BankStore(path, tmp_path / "assets", tmp_path / "report.json")
    questions, total = reopened.questions(subject="english2")

    assert total == 1
    assert questions[0].chapter is None
    # 升级后没重新导入也要有考点可选：迁移时按现有的题补一次词表。
    (chapter,) = reopened.topics("english2")
    assert [(item.topic, item.questions) for item in chapter.topics] == [("阅读理解", 1)]
    # 老库里没有章信息，408 也只能落到平铺那组。
    assert [item.chapter for item in reopened.topics("cs408")] == [""]


def _client(tmp_path: Path) -> TestClient:
    settings = Settings(
        llm_model=OFFLINE_MODEL,
        bank_path=tmp_path / "bank.db",
        bank_assets=tmp_path / "assets",
        bank_report=tmp_path / "report.json",
    )
    return TestClient(create_app(settings))


def test_the_topics_endpoint_groups_by_chapter(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    body = client.get("/bank/topics", params={"subject": "cs408"}).json()

    assert [chapter["chapter"] for chapter in body["chapters"]] == ["操作系统", "线性表"]
    flat = client.get("/bank/topics", params={"subject": "english2"}).json()
    assert flat == {
        "chapters": [{"chapter": "", "topics": [{"topic": "阅读理解", "questions": 1}]}]
    }
    assert client.get("/bank/topics", params={"subject": "math2"}).json() == {"chapters": []}
    assert client.get("/bank/topics").status_code == 422


def test_questions_can_be_filtered_by_chapter(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    body = client.get("/bank/questions", params={"subject": "cs408", "chapter": "线性表"}).json()

    assert body["total"] == 2
    assert [question["chapter"] for question in body["questions"]] == ["线性表", "线性表"]
    assert body["questions"][0]["topic"] == "链表"


def test_the_topics_endpoint_is_404_without_a_bank(tmp_path: Path) -> None:
    client = _client(tmp_path)

    response = client.get("/bank/topics", params={"subject": "cs408"})

    assert response.status_code == 404
    assert "还没有导入题库" in response.json()["detail"]
