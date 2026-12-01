"""导入报告：写到 `data/bank-report.json`，并在终端打一张每科每年的计数表。"""

import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from unicodedata import east_asian_width

from asktolearn.bank.importers.base import ImportWarning
from asktolearn.bank.models import SUBJECTS
from asktolearn.bank.store import BankStore

HEADERS = ("科目", "年份", "单选", "多选", "文本", "缺答案", "解析失败", "素材")
_COLUMNS = ("subject", "year", "single", "multiple", "text", "missing_answer", "failed", "assets")


def build_report(
    store: BankStore,
    *,
    since: int,
    db: Path,
    assets: Path,
    failed: dict[str, int],
    warnings: list[ImportWarning],
) -> dict[str, Any]:
    papers: list[dict[str, Any]] = []
    for counts in store.summary():
        papers.append(
            {
                "id": counts.id,
                "subject": counts.subject,
                "subject_name": SUBJECTS.get(counts.subject, counts.subject),
                "year": counts.year,
                "title": counts.title,
                "questions": counts.questions,
                "single": counts.single,
                "multiple": counts.multiple,
                "text": counts.text,
                "missing_answer": counts.missing_answer,
                "failed": failed.get(counts.id, 0),
                "assets": counts.assets,
                "kinds": dict(counts.kinds),
            }
        )
    totals = {
        "papers": len(papers),
        "questions": sum(paper["questions"] for paper in papers),
        "single": sum(paper["single"] for paper in papers),
        "multiple": sum(paper["multiple"] for paper in papers),
        "text": sum(paper["text"] for paper in papers),
        "missing_answer": sum(paper["missing_answer"] for paper in papers),
        "failed": sum(paper["failed"] for paper in papers),
        "assets": sum(paper["assets"] for paper in papers),
    }
    return {
        "generated_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "since": since,
        "db": str(db),
        "assets": str(assets),
        "totals": totals,
        "subjects": sorted({paper["subject"] for paper in papers}),
        "papers": papers,
        "warnings": [
            {
                "subject": warning.subject,
                "year": warning.year,
                "where": warning.where,
                "message": warning.message,
            }
            for warning in warnings
        ],
    }


def write_report(path: Path, report: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def _width(value: str) -> int:
    return sum(2 if east_asian_width(char) in "WF" else 1 for char in value)


def _row(cells: tuple[str, ...], widths: list[int]) -> str:
    padded = [
        cell + " " * (width - _width(cell)) for cell, width in zip(cells, widths, strict=True)
    ]
    return "  ".join(padded).rstrip()


def print_table(report: dict[str, Any]) -> None:
    rows: list[tuple[str, ...]] = [
        (
            str(paper["subject_name"]),
            str(paper["year"]),
            str(paper["single"]),
            str(paper["multiple"]),
            str(paper["text"]),
            str(paper["missing_answer"]),
            str(paper["failed"]),
            str(paper["assets"]),
        )
        for paper in report["papers"]
    ]
    totals = report["totals"]
    rows.append(
        (
            "合计",
            "-",
            str(totals["single"]),
            str(totals["multiple"]),
            str(totals["text"]),
            str(totals["missing_answer"]),
            str(totals["failed"]),
            str(totals["assets"]),
        )
    )
    widths = [
        max(_width(line[index]) for line in [HEADERS, *rows]) for index in range(len(HEADERS))
    ]
    print(_row(HEADERS, widths))
    print(_row(tuple("-" * width for width in widths), widths))
    for line in rows:
        print(_row(line, widths))
    print(f"共 {totals['papers']} 份试卷、{totals['questions']} 道题。")
