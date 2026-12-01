"""导入历年真题。

    uv run --no-sync python -m asktolearn.bank.cli import --root <qbank> --since 2016

只读题库源目录，库和素材写进后端数据目录（已 gitignore），不进仓库。
"""

import argparse
import sys
from collections.abc import Sequence
from pathlib import Path

from asktolearn.bank.importers import IMPORTERS, ImportContext
from asktolearn.bank.report import build_report, print_table, write_report
from asktolearn.bank.store import BankStore

DEFAULT_DB = Path("data/bank.db")
DEFAULT_ASSETS = Path("data/bank-assets")
DEFAULT_REPORT = Path("data/bank-report.json")


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m asktolearn.bank.cli")
    commands = parser.add_subparsers(dest="command", required=True)
    run = commands.add_parser("import", help="把 qbank 目录里的真题导入题库")
    run.add_argument("--root", type=Path, required=True, help="qbank 目录（只读）")
    run.add_argument("--since", type=int, default=2016, help="从哪一年开始导入")
    run.add_argument(
        "--subjects",
        default=",".join(IMPORTERS),
        help=f"逗号分隔，默认全部：{','.join(IMPORTERS)}",
    )
    run.add_argument("--out", type=Path, default=DEFAULT_DB, help="题库 SQLite 文件")
    run.add_argument("--assets", type=Path, default=DEFAULT_ASSETS, help="素材目录")
    run.add_argument("--report", type=Path, default=DEFAULT_REPORT, help="导入报告 JSON")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    root: Path = args.root
    if not root.is_dir():
        print(f"找不到题库源目录：{root}", file=sys.stderr)
        return 2
    subjects = [name.strip() for name in str(args.subjects).split(",") if name.strip()]
    unknown = [name for name in subjects if name not in IMPORTERS]
    if unknown:
        print(f"不认识的科目：{','.join(unknown)}（可选 {','.join(IMPORTERS)}）", file=sys.stderr)
        return 2
    store = BankStore(args.out, args.assets, args.report)
    context = ImportContext(root, args.assets)
    failed: dict[str, int] = {}
    imported = 0
    for subject in subjects:
        for paper in IMPORTERS[subject](context, args.since):
            store.save_paper(paper)
            failed[paper.id] = paper.failed
            imported += 1
            print(f"{paper.id}：{len(paper.questions)} 题")
    if imported == 0:
        print("没有导入任何试卷，检查 --root 和 --since。", file=sys.stderr)
        return 1
    report = build_report(
        store,
        since=args.since,
        db=args.out,
        assets=args.assets,
        failed=failed,
        warnings=context.warnings,
    )
    write_report(args.report, report)
    print_table(report)
    if context.warnings:
        print(f"共 {len(context.warnings)} 条告警，见 {args.report}。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
