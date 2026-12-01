"""导入命令和报告：写库、写报告、终端计数表。"""

import json
from pathlib import Path

import pytest

from asktolearn.bank import cli
from asktolearn.bank.importers import ImportContext
from asktolearn.bank.models import ImportedPaper, ImportedQuestion, ImportedSection
from asktolearn.bank.report import build_report, print_table
from asktolearn.bank.store import BankStore

POLITICS = {
    "questions": [
        {
            "id": "2016-01",
            "year": 2016,
            "number": 1,
            "type": "single",
            "subject": "马原",
            "knowledgePoint": "运动与静止",
            "tags": ["运动与静止"],
            "stem": "动和静的关系是",
            "options": {"A": "甲", "B": "乙", "C": "丙", "D": "丁"},
            "answer": ["B"],
            "verified": True,
        },
        {
            "id": "2016-34",
            "year": 2016,
            "number": 34,
            "type": "analysis",
            "subject": "马原",
            "knowledgePoint": "认识与实践",
            "stem": "材料分析题",
            "options": None,
            "answer": None,
            "referenceAnswer": "参考答案",
            "verified": False,
        },
    ]
}


def _root(tmp_path: Path) -> Path:
    root = tmp_path / "qbank"
    path = root / "Nishino0525Nanase__kaoyan-politics" / "dist" / "questions.json"
    path.parent.mkdir(parents=True)
    path.write_text(json.dumps(POLITICS, ensure_ascii=False), encoding="utf-8")
    return root


def _tiny_paper() -> ImportedPaper:
    question = ImportedQuestion(
        number=1,
        kind="choice",
        stem="1+1=?",
        options=("1", "2"),
        answer={"choices": [1]},
        score=4.0,
        topic="加法",
        tags=("加法", "数学二"),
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


def test_the_import_command_writes_the_bank_and_the_report(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    root = _root(tmp_path)
    out = tmp_path / "data" / "bank.db"
    report_path = tmp_path / "data" / "bank-report.json"

    code = cli.main(
        [
            "import",
            "--root",
            str(root),
            "--subjects",
            "politics",
            "--out",
            str(out),
            "--assets",
            str(tmp_path / "data" / "bank-assets"),
            "--report",
            str(report_path),
        ]
    )

    assert code == 0
    assert out.exists() and report_path.exists()
    report = json.loads(report_path.read_text(encoding="utf-8"))
    assert report["totals"] == {
        "papers": 1,
        "questions": 2,
        "single": 1,
        "multiple": 0,
        "text": 1,
        "missing_answer": 0,
        "failed": 0,
        "assets": 0,
    }
    assert report["papers"][0]["id"] == "politics-2016"
    assert report["papers"][0]["kinds"] == {"single": 1, "analysis": 1}
    printed = capsys.readouterr().out
    assert "政治" in printed and "合计" in printed
    assert (
        BankStore(out, tmp_path / "data" / "bank-assets", report_path).paper("politics-2016")
        is not None
    )


def test_import_needs_a_root_and_known_subjects(tmp_path: Path) -> None:
    assert cli.main(["import", "--root", str(tmp_path / "nope")]) == 2
    assert cli.main(["import", "--root", str(tmp_path), "--subjects", "nope"]) == 2


def test_report_counts_papers_and_warnings(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    store = BankStore(tmp_path / "bank.db", tmp_path / "assets", tmp_path / "report.json")
    store.save_paper(_tiny_paper())
    context = ImportContext(tmp_path, tmp_path / "assets")
    context.warn("math2", 2017, "第 6 题", "配图不存在")

    report = build_report(
        store,
        since=2016,
        db=tmp_path / "bank.db",
        assets=tmp_path / "assets",
        failed={"math2-2016": 0},
        warnings=context.warnings,
    )

    assert report["totals"] == {
        "papers": 1,
        "questions": 1,
        "single": 1,
        "multiple": 0,
        "text": 0,
        "missing_answer": 0,
        "failed": 0,
        "assets": 0,
    }
    assert report["papers"][0]["id"] == "math2-2016"
    assert report["papers"][0]["kinds"] == {"choice": 1}
    assert report["warnings"][0]["where"] == "第 6 题"

    print_table(report)
    printed = capsys.readouterr().out
    assert "合计" in printed and "数学二" in printed
