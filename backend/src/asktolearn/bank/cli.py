"""导入历年真题、给题库建语义检索的索引。

    uv run --no-sync python -m asktolearn.bank.cli import --root <qbank> --since 2016
    uv run --no-sync python -m asktolearn.bank.cli embed

只读题库源目录，库和素材写进后端数据目录（已 gitignore），不进仓库。
"""

import argparse
import asyncio
import sqlite3
import sys
from collections.abc import Sequence
from pathlib import Path

import httpx

from asktolearn.bank.embeddings import build_embedder, index_questions
from asktolearn.bank.importers import IMPORTERS, ImportContext
from asktolearn.bank.jsliteral import JsParseError
from asktolearn.bank.report import build_report, print_table, write_report
from asktolearn.bank.store import BankStore
from asktolearn.config import get_settings
from asktolearn.runtime import load_settings

DEFAULT_DB = Path("data/bank.db")
DEFAULT_ASSETS = Path("data/bank-assets")
DEFAULT_REPORT = Path("data/bank-report.json")
# 每次请求嵌多少题：太少往返多，太多一次超时就要重来一大段。
EMBED_CHUNK = 200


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
    embed = commands.add_parser("embed", help="给题库的题建语义检索的索引")
    embed.add_argument("--db", type=Path, default=DEFAULT_DB, help="题库 SQLite 文件")
    embed.add_argument("--assets", type=Path, default=DEFAULT_ASSETS, help="素材目录")
    embed.add_argument("--subject", default=None, help="只嵌这一科，默认全部")
    embed.add_argument("--force", action="store_true", help="题面没变也重嵌一遍")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    if args.command == "embed":
        return asyncio.run(_embed(args))
    return _import(args)


def _import(args: argparse.Namespace) -> int:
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
        try:
            for paper in IMPORTERS[subject](context, args.since):
                try:
                    store.save_paper(paper)
                except (sqlite3.Error, OSError, ValueError) as error:
                    # 一份卷子写不进去（磁盘、锁、坏数据）不该让后面的科目都不导。
                    print(f"{paper.id}：导入失败，跳过（{error}）", file=sys.stderr)
                    continue
                failed[paper.id] = paper.failed
                imported += 1
                print(f"{paper.id}：{len(paper.questions)} 题")
        except (JsParseError, ValueError, UnicodeError, OSError) as error:
            # 适配器里单题失败只记 warning；整份来源读不了（坏 JS、编码）时只放弃这一科。
            print(f"{subject}：来源处理中断（{error}）", file=sys.stderr)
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


async def _embed(args: argparse.Namespace) -> int:
    """嵌入设置和配置页一致：读环境变量，再叠加 `data/config.json` 里的值。"""
    settings = load_settings(get_settings())
    store = BankStore(args.db, args.assets, None)
    if not store.ready():
        print(f"题库里还没有题：{args.db}（先跑 import）", file=sys.stderr)
        return 2
    async with httpx.AsyncClient(timeout=60.0) as client:
        embedder = build_embedder(settings, client)
        if embedder is None:
            print(
                "没有配置嵌入服务：设 ASKTOLEARN_EMBEDDING_BASE_URL 和 ASKTOLEARN_EMBEDDING_MODEL，"
                "或在配置页的「语义检索」里填。",
                file=sys.stderr,
            )
            return 2
        # force 会重嵌所有题，分批循环每次都会从头开始，所以它不分批。
        limit = None if args.force else EMBED_CHUNK
        while True:
            stats = await index_questions(
                store,
                embedder,
                subject=args.subject,
                force=args.force,
                limit=limit,
            )
            print(
                f"嵌入 {stats.embedded} 题，跳过 {stats.skipped}，失败 {stats.failed}，"
                f"还剩 {stats.remaining} 道",
                flush=True,
            )
            if stats.remaining == 0:
                break
            if stats.embedded == 0 and stats.failed == 0:
                print("这一批没有进展，先停下：检查嵌入服务。", file=sys.stderr)
                return 1
    total, embedded = store.embedding_counts(model=embedder.model, subject=args.subject)
    print(f"索引完成：{embedded} / {total} 题（模型 {embedder.model}）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
