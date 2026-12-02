"""考点同义归并：只抹平写法差异，不合并词义不同的考点；词表、筛选和统计都按归并名工作。"""

import sqlite3
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from asktolearn.app import create_app
from asktolearn.bank.models import ImportedPaper, ImportedQuestion, ImportedSection
from asktolearn.bank.store import BankStore
from asktolearn.bank.topics import canonical, display_names
from asktolearn.config import OFFLINE_MODEL, Settings


@pytest.mark.parametrize(
    ("left", "right"),
    [
        ("定积分的计算", "定积分计算"),
        ("定积分及其应用", "定积分的应用"),
        ("特征值与特征向量", "特征值和特征向量"),
        ("二重积分计算", " 二重积分的计算 "),
        ("反常积分的敛散性", "反常积分的敛散性。"),
        ("Ｂ树", "B树"),
    ],
)
def test_writing_variants_of_one_topic_merge(left: str, right: str) -> None:
    assert canonical(left) == canonical(right)


@pytest.mark.parametrize(
    ("left", "right"),
    [
        # 多一个词就是另一个考点：计算、应用、证明要分开。
        ("定积分的计算", "定积分的应用"),
        ("斜渐近线", "斜渐近线计算"),
        ("反常积分的敛散性", "反常积分的收敛性"),
        ("资本主义经济危机", "资本主义的历史地位"),
        # 「B+树」里的加号是名字的一部分。
        ("B树", "B+树"),
        ("C语言", "C++"),
    ],
)
def test_different_topics_stay_apart(left: str, right: str) -> None:
    assert canonical(left) != canonical(right)


def test_the_merged_name_is_the_most_common_writing() -> None:
    names = display_names(
        [("math2", "定积分的计算", 3), ("math2", "定积分计算", 6), ("math2", "极限", 1)]
    )

    assert names[("math2", "定积分计算")] == "定积分计算"
    assert names[("math2", "定积分的计算")] == "定积分计算"
    # 只有一个写法的考点原样用自己。
    assert names[("math2", "极限")] == "极限"


def test_a_tie_goes_to_the_shorter_name() -> None:
    names = display_names(
        [("politics", "商品经济的基本矛盾", 2), ("politics", "商品经济基本矛盾", 2)]
    )

    assert names[("politics", "商品经济的基本矛盾")] == "商品经济基本矛盾"


def _question(number: int, topic: str) -> ImportedQuestion:
    return ImportedQuestion(
        number=number,
        kind="choice",
        stem=f"第 {number} 题题干",
        options=("甲", "乙"),
        answer={"choices": [0]},
        score=2.0,
        topic=topic,
        tags=(topic, "数学二"),
        verify="ok",
    )


def _seed(tmp_path: Path) -> BankStore:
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
                    questions=(
                        _question(1, "定积分的计算"),
                        _question(2, "定积分计算"),
                        _question(3, "定积分计算"),
                        _question(4, "极限计算"),
                    ),
                ),
            ),
        )
    )
    return store


def test_the_vocabulary_merges_the_variants_and_sums_their_counts(tmp_path: Path) -> None:
    (chapter,) = _seed(tmp_path).topics("math2")

    assert [(item.topic, item.questions) for item in chapter.topics] == [
        ("定积分计算", 3),
        ("极限计算", 1),
    ]


def test_the_original_topic_is_not_rewritten(tmp_path: Path) -> None:
    store = _seed(tmp_path)

    # 归并只在读的时候算：库里存的还是来源的原写法，规则改了不用重导入。
    with sqlite3.connect(tmp_path / "bank.db") as connection:
        stored = dict(connection.execute("SELECT id, topic FROM questions").fetchall())
    assert stored["math2-2016-1"] == "定积分的计算"
    assert stored["math2-2016-2"] == "定积分计算"
    # 但读接口返回的考点已经是归并后的展示名。
    assert [question.topic for question in store.questions(subject="math2")[0]][:2] == [
        "定积分计算",
        "定积分计算",
    ]


def _client(tmp_path: Path) -> TestClient:
    _seed(tmp_path)
    settings = Settings(
        llm_model=OFFLINE_MODEL,
        bank_path=tmp_path / "bank.db",
        bank_assets=tmp_path / "assets",
        bank_report=tmp_path / "report.json",
    )
    return TestClient(create_app(settings))


def test_filtering_by_either_writing_finds_both_variants(tmp_path: Path) -> None:
    client = _client(tmp_path)

    merged = client.get("/bank/questions", params={"subject": "math2", "topic": "定积分计算"})
    original = client.get("/bank/questions", params={"subject": "math2", "topic": "定积分的计算"})

    assert merged.json()["total"] == 3
    assert original.json()["total"] == 3


def test_stats_group_by_merged_topic(tmp_path: Path) -> None:
    client = _client(tmp_path)

    body = client.get("/bank/stats", params={"subject": "math2", "by": "tag"}).json()

    groups = {group["key"]: group["questions"] for group in body["groups"]}
    assert groups["定积分计算"] == 3
    assert "定积分的计算" not in groups
