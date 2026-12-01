"""题库存储：重复导入不重复、人工校对不被覆盖、答案校验。"""

from pathlib import Path

import pytest

from asktolearn.bank.models import ImportedPaper, ImportedQuestion, ImportedSection
from asktolearn.bank.store import BankMissing, BankStore


def _paper() -> ImportedPaper:
    question = ImportedQuestion(
        number=1,
        kind="choice",
        stem="1+1=?",
        options=("1", "2"),
        answer={"choices": [1]},
        score=4.0,
        tags=("加法", "数学二"),
        topic="加法",
        source="fixture",
    )
    return ImportedPaper(
        subject="math2",
        year=2016,
        title="fixture",
        score_total=4.0,
        duration_min=180,
        source="fixture",
        sections=(
            ImportedSection(title="一、选择题", kind="choice", score=4.0, questions=(question,)),
        ),
    )


def _store(tmp_path: Path) -> BankStore:
    return BankStore(tmp_path / "bank.db", tmp_path / "assets", tmp_path / "report.json")


def test_a_missing_file_is_not_an_empty_bank(tmp_path: Path) -> None:
    store = _store(tmp_path)

    assert store.ready() is False
    with pytest.raises(BankMissing, match="还没有导入题库"):
        store.papers()


def test_importing_twice_does_not_duplicate_questions(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.save_paper(_paper())
    store.save_paper(_paper())

    detail = store.paper("math2-2016")
    assert detail is not None
    assert detail.paper.questions == 1
    assert len(detail.sections) == 1
    assert len(detail.sections[0].questions) == 1
    assert store.ready() is True


def test_manual_edits_survive_reimport(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.save_paper(_paper())

    updated = store.patch("math2-2016-1", answer="A", retired=True)
    assert updated is not None
    assert updated.answer == {"choices": [0]}
    assert updated.verify == "manual"

    store.save_paper(_paper())
    kept = store.question("math2-2016-1")
    assert kept is not None
    assert kept.answer == {"choices": [0]}
    assert kept.verify == "manual"
    assert kept.retired is True


def test_patch_rejects_a_bad_answer(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.save_paper(_paper())

    with pytest.raises(ValueError, match="越界"):
        store.patch("math2-2016-1", answer="E")
    with pytest.raises(ValueError, match="不能为空"):
        store.patch("math2-2016-1", answer=" ")
    assert store.patch("nope", answer="A") is None
