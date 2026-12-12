"""学习计划：日计划和月计划，带进度、完成情况和 AI 的评价建议。

学生自己在计划页里加、改、勾、拖进度，模型用 `set_plan` 排、用 `get_plan` 查、
用 `update_plan_item` 推进度和写评价。和记忆、学习存储共用同一个 SQLite 文件和开关。

一条计划有 `scope`：`day` 是某一天要做的具体任务（`day` 是那天，`month` 为空），
`month` 是这个月的阶段目标（`day` 固定落在该月 1 号，`month` 是 `YYYY-MM`）。
`done` 和 `progress` 是同一件事的两种说法，服务端统一换算：`done=true` 就是 100%，100% 就是已完成。
"""

import contextlib
import re
import sqlite3
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Annotated, Literal

from pydantic import AfterValidator, Field

from asktolearn.services.database import Database

MAX_ITEMS = 300
MAX_TEXT_CHARS = 80
MAX_NOTE_CHARS = 300
# 已完成的项在计划里再留这么多天。
DONE_KEEP_DAYS = 14

Scope = Literal["day", "month"]


def _check_day(value: str) -> str:
    date.fromisoformat(value)  # 2026-02-30 这类不存在的日子在这里抛 ValueError
    return value


def _check_month(value: str) -> str:
    match = re.fullmatch(r"(\d{4})-(\d{2})", value)
    if match is None or not 1 <= int(match.group(2)) <= 12:
        raise ValueError("月份要写成 YYYY-MM")
    return value


Day = Annotated[str, Field(pattern=r"^\d{4}-\d{2}-\d{2}$"), AfterValidator(_check_day)]
Month = Annotated[str, Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$"), AfterValidator(_check_month)]
Text = Annotated[str, Field(min_length=1, max_length=MAX_TEXT_CHARS)]
Note = Annotated[str, Field(max_length=MAX_NOTE_CHARS)]


def today_of(local_time: datetime | None) -> date:
    """学生那边的「今天」：取请求带来的本地时间的日期，没有就用服务器本地日期。"""
    return (local_time or datetime.now()).date()


_SCHEMA = """
CREATE TABLE IF NOT EXISTS plan_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    day TEXT NOT NULL,
    text TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    scope TEXT NOT NULL DEFAULT 'day',
    month TEXT,
    progress INTEGER NOT NULL DEFAULT 0,
    evaluation TEXT NOT NULL DEFAULT '',
    suggestion TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT ''
);
"""

_COLUMNS = (
    "id, day, text, done, created_at, scope, month, progress, evaluation, suggestion, updated_at"
)

# 老库（只有 id / day / text / done / created_at）要补的列。新加的列都得有默认值，
# `ALTER TABLE ADD COLUMN` 才加得上去。
_ADDED_COLUMNS = (
    ("scope", "TEXT NOT NULL DEFAULT 'day'"),
    ("month", "TEXT"),
    ("progress", "INTEGER NOT NULL DEFAULT 0"),
    ("evaluation", "TEXT NOT NULL DEFAULT ''"),
    ("suggestion", "TEXT NOT NULL DEFAULT ''"),
    ("updated_at", "TEXT NOT NULL DEFAULT ''"),
)


class PlanFull(Exception):
    pass


@dataclass(frozen=True)
class PlanItem:
    id: int
    day: str
    text: str
    done: bool
    created_at: str
    scope: str = "day"
    month: str | None = None
    progress: int = 0
    evaluation: str = ""
    suggestion: str = ""
    updated_at: str = ""


@dataclass(frozen=True)
class PlanDraft:
    """模型要排的一项。`item_id` 给的是已有项的编号时原地更新，进度和评价不会丢。"""

    day: str
    text: str
    scope: str = "day"
    month: str | None = None
    progress: int | None = None
    evaluation: str | None = None
    suggestion: str | None = None
    item_id: int | None = None


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _item(row: tuple[object, ...]) -> PlanItem:
    return PlanItem(
        id=int(row[0]),  # type: ignore[call-overload]
        day=str(row[1]),
        text=str(row[2]),
        done=bool(row[3]),
        created_at=str(row[4]),
        scope=str(row[5]),
        month=str(row[6]) if row[6] else None,
        progress=int(row[7]),  # type: ignore[call-overload]
        evaluation=str(row[8]),
        suggestion=str(row[9]),
        updated_at=str(row[10]),
    )


def normalize_scope(day: str, scope: str, month: str | None) -> tuple[str, str | None]:
    """把 (day, scope, month) 统一成库里的形状；不合格抛 `ValueError`。

    月计划落在该月 1 号（排序和老的按 `day` 过滤都能用），`month` 一定有；
    日计划的 `month` 一律为空。只给 `month` 不给 `day` 时由调用方补 1 号。
    """
    if scope == "day":
        if month is not None:
            raise ValueError("日计划没有月份，要排月计划请把 scope 设为 month")
        return day, None
    if scope != "month":
        raise ValueError("scope 只能是 day 或 month")
    key = month if month is not None else day[:7]
    try:
        _check_month(key)
    except ValueError as error:
        raise ValueError("月份要写成 YYYY-MM") from error
    if key != day[:7]:
        raise ValueError(f"日期 {day} 和月份 {key} 对不上")
    return f"{key}-01", key


def sync_progress(done: bool | None, progress: int | None) -> tuple[bool, int] | None:
    """`done` 和 `progress` 互相换算；两个都给时以 `progress` 为准。都没给返回 None。"""
    if progress is not None:
        if not 0 <= progress <= 100:
            raise ValueError("进度要在 0 到 100 之间")
        return progress == 100, progress
    if done is not None:
        return done, 100 if done else 0
    return None


def check_note(value: str) -> str:
    if len(value) > MAX_NOTE_CHARS:
        raise ValueError(f"评价和建议最多 {MAX_NOTE_CHARS} 个字")
    return value


def _migrate_progress(connection: sqlite3.Connection) -> None:
    """老库只有 done：补上 scope / month / progress / evaluation / suggestion / updated_at。

    可重复执行：先拿写锁再查列，同时迁移时后到的看到的已经是新表。
    完成的项补成 100%，没完成的 0%；`updated_at` 回填成创建时间。
    """
    connection.execute("BEGIN IMMEDIATE")
    try:
        columns = {row[1] for row in connection.execute("PRAGMA table_info(plan_items)")}
        for name, ddl in _ADDED_COLUMNS:
            if name not in columns:
                connection.execute(f"ALTER TABLE plan_items ADD COLUMN {name} {ddl}")
        connection.execute("UPDATE plan_items SET progress = 100 WHERE done = 1 AND progress = 0")
        connection.execute("UPDATE plan_items SET progress = 0 WHERE done = 0 AND progress = 100")
        connection.execute("UPDATE plan_items SET updated_at = created_at WHERE updated_at = ''")
        connection.execute(
            "UPDATE plan_items SET scope = 'day' WHERE scope NOT IN ('day', 'month')"
        )
        connection.execute(
            "UPDATE plan_items SET month = substr(day, 1, 7)"
            " WHERE scope = 'month' AND (month IS NULL OR month = '')"
        )
        connection.execute("UPDATE plan_items SET month = NULL WHERE scope = 'day'")
        connection.commit()
    except sqlite3.Error:
        connection.rollback()
        raise


class PlanStore:
    def __init__(self, path: Path) -> None:
        self._db = Database(path, _SCHEMA, _migrate_progress)

    def view(self, today: date) -> list[PlanItem]:
        """全部未完成项，加上最近 `DONE_KEEP_DAYS` 天内完成的，按日期、编号排。

        月计划额外按 `month` 保留本月的（哪怕 1 号已经过去两周多）：本月目标是这个月里
        一直要看的东西，不能因为过了保留期就消失。
        """
        since = (today - timedelta(days=DONE_KEEP_DAYS)).isoformat()
        month = since[:7]
        with contextlib.closing(self._db.connect()) as connection:
            rows = connection.execute(
                f"SELECT {_COLUMNS} FROM plan_items"
                " WHERE done = 0 OR day >= ? OR (scope = 'month' AND month >= ?)"
                " ORDER BY day, id",
                (since, month),
            ).fetchall()
        return [_item(row) for row in rows]

    def get(self, item_id: int) -> PlanItem | None:
        with contextlib.closing(self._db.connect()) as connection:
            row = connection.execute(
                f"SELECT {_COLUMNS} FROM plan_items WHERE id = ?", (item_id,)
            ).fetchone()
        return _item(row) if row else None

    def add(
        self,
        day: str,
        text: str,
        *,
        scope: str = "day",
        month: str | None = None,
        reuse_existing: bool = False,
    ) -> PlanItem:
        if not text.strip():
            raise ValueError("计划内容不能为空")
        day, month = normalize_scope(day, scope, month)
        with contextlib.closing(self._db.connect()) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            if reuse_existing:
                row = connection.execute(
                    f"SELECT {_COLUMNS} FROM plan_items WHERE day=? AND text=? AND scope=?"
                    " ORDER BY done, id LIMIT 1",
                    (day, text, scope),
                ).fetchone()
                if row is not None:
                    return _item(row)
            (count,) = connection.execute("SELECT COUNT(*) FROM plan_items").fetchone()
            if count >= MAX_ITEMS:
                raise PlanFull
            created_at = _now()
            cursor = connection.execute(
                "INSERT INTO plan_items"
                " (day, text, done, created_at, scope, month, progress, evaluation, suggestion,"
                " updated_at) VALUES (?, ?, 0, ?, ?, ?, 0, '', '', ?)",
                (day, text, created_at, scope, month, created_at),
            )
        item_id = cursor.lastrowid or 0
        return PlanItem(item_id, day, text, False, created_at, scope, month, 0, "", "", created_at)

    def update(
        self,
        item_id: int,
        *,
        done: bool | None = None,
        text: str | None = None,
        day: str | None = None,
        progress: int | None = None,
        evaluation: str | None = None,
        suggestion: str | None = None,
        month: str | None = None,
    ) -> PlanItem | None:
        """只改给了的字段；`done` / `progress` 互相换算，`updated_at` 跟着变。"""
        with contextlib.closing(self._db.connect()) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute(
                f"SELECT {_COLUMNS} FROM plan_items WHERE id = ?", (item_id,)
            ).fetchone()
            if row is None:
                return None
            current = _item(row)
            changes: dict[str, object] = {}
            if text is not None:
                if not text.strip():
                    raise ValueError("计划内容不能为空")
                changes["text"] = text
            if evaluation is not None:
                changes["evaluation"] = check_note(evaluation)
            if suggestion is not None:
                changes["suggestion"] = check_note(suggestion)
            if day is not None or month is not None:
                # 月计划改日期时月份跟着走；只给 month 就落到那个月 1 号。
                if current.scope == "month":
                    new_month = month if month is not None else (day or current.day)[:7]
                    new_day = day if day is not None else f"{new_month}-01"
                else:
                    new_month = month
                    new_day = day if day is not None else current.day
                new_day, new_month = normalize_scope(new_day, current.scope, new_month)
                changes["day"] = new_day
                changes["month"] = new_month
            synced = sync_progress(done, progress)
            if synced is not None:
                changes["done"] = 1 if synced[0] else 0
                changes["progress"] = synced[1]
            if changes:
                changes["updated_at"] = _now()
                assignments = ", ".join(f"{name} = ?" for name in changes)
                connection.execute(
                    f"UPDATE plan_items SET {assignments} WHERE id = ?",
                    (*changes.values(), item_id),
                )
            row = connection.execute(
                f"SELECT {_COLUMNS} FROM plan_items WHERE id = ?", (item_id,)
            ).fetchone()
        return _item(row) if row else None

    def replace_open(self, entries: list[PlanDraft]) -> int:
        """用模型给的计划替换未完成项，已完成的保留；返回排好的项数。

        - 日计划和月计划分开处理：这次没给月计划，就不动已有的月目标（反之亦然）。
        - 带着已有**未完成**项编号来的项原地更新：进度、评价、建议都不丢；
          已完成的项不在这套语义里，带它的编号来当作新排的一项。
        - 总数超上限时先丢最旧的已完成项。
        """
        created_at = _now()
        drafts = [
            PlanDraft(
                day=entry.day,
                text=entry.text,
                scope=entry.scope,
                month=entry.month,
                progress=entry.progress,
                evaluation=entry.evaluation,
                suggestion=entry.suggestion,
                item_id=entry.item_id,
            )
            for entry in entries
        ]
        for entry in drafts:
            if not entry.text.strip():
                raise ValueError("计划内容不能为空")
        has_day = any(entry.scope != "month" for entry in drafts)
        has_month = any(entry.scope == "month" for entry in drafts)
        if not drafts:
            # 空列表当作清空，和以前的行为一致。
            has_day = has_month = True

        inserts: list[tuple[str, str, str, str | None, int, int, str, str]] = []
        with contextlib.closing(self._db.connect()) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            kept: set[int] = set()
            for entry in drafts:
                current: PlanItem | None = None
                if entry.item_id is not None:
                    row = connection.execute(
                        f"SELECT {_COLUMNS} FROM plan_items WHERE id = ?", (entry.item_id,)
                    ).fetchone()
                    found = _item(row) if row else None
                    if found is not None and not found.done:
                        current = found
                if current is None:
                    day, month = normalize_scope(entry.day, entry.scope, entry.month)
                    synced = sync_progress(None, entry.progress)
                    inserts.append(
                        (
                            day,
                            entry.text,
                            "month" if month is not None else "day",
                            month,
                            1 if synced and synced[0] else 0,
                            synced[1] if synced else 0,
                            check_note(entry.evaluation or ""),
                            check_note(entry.suggestion or ""),
                        )
                    )
                    continue
                # 带编号的原地更新：类型沿用原来那一项，进度和评价没给就保留。
                day, month = normalize_scope(entry.day, current.scope, entry.month)
                synced = sync_progress(None, entry.progress)
                connection.execute(
                    "UPDATE plan_items SET day = ?, text = ?, month = ?, done = ?, progress = ?,"
                    " evaluation = ?, suggestion = ?, updated_at = ? WHERE id = ?",
                    (
                        day,
                        entry.text,
                        month,
                        (1 if synced[0] else 0) if synced else int(current.done),
                        synced[1] if synced else current.progress,
                        current.evaluation
                        if entry.evaluation is None
                        else check_note(entry.evaluation),
                        current.suggestion
                        if entry.suggestion is None
                        else check_note(entry.suggestion),
                        created_at,
                        current.id,
                    ),
                )
                kept.add(current.id)

            if has_day:
                self._delete_open(connection, "day", kept)
            if has_month:
                self._delete_open(connection, "month", kept)

            # 先给新项腾位置：超上限时丢最旧的已完成项（总数 = 留下的 + 这次新排的）。
            connection.execute(
                "DELETE FROM plan_items WHERE id NOT IN"
                " (SELECT id FROM plan_items ORDER BY day DESC, id DESC LIMIT ?)",
                (max(0, MAX_ITEMS - len(inserts)),),
            )
            if inserts:
                connection.executemany(
                    "INSERT INTO plan_items (day, text, scope, month, done, progress,"
                    " evaluation, suggestion, created_at, updated_at)"
                    " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    [(*row, created_at, created_at) for row in inserts],
                )
        return len(drafts)

    @staticmethod
    def _delete_open(connection: sqlite3.Connection, scope: str, kept: set[int]) -> None:
        ids = sorted(kept)
        placeholders = f" AND id NOT IN ({', '.join('?' for _ in ids)})" if ids else ""
        connection.execute(
            f"DELETE FROM plan_items WHERE done = 0 AND scope = ?{placeholders}",
            (scope, *ids),
        )

    def delete(self, item_id: int) -> bool:
        with contextlib.closing(self._db.connect()) as connection, connection:
            return (
                connection.execute("DELETE FROM plan_items WHERE id = ?", (item_id,)).rowcount > 0
            )

    def clear(self) -> None:
        with contextlib.closing(self._db.connect()) as connection, connection:
            connection.execute("DELETE FROM plan_items")


# 注入提示词的额度：计划只是让模型知道进度，别挤掉题目本身。
MAX_PROMPT_ITEMS = 10
MAX_PROMPT_CHARS = 900
MAX_PROMPT_ITEM_CHARS = 40
MAX_PROMPT_NOTE_CHARS = 24
PLAN_HEADING = "学生的学习计划："
DONE_LABEL = "已完成"


def _scope_label(item: PlanItem, today_text: str, month_key: str) -> str:
    if item.scope == "month":
        item_month = item.month or item.day[:7]
        if item_month == month_key:
            return "本月"
        return f"{item_month}（{'已过' if item_month < month_key else '之后'}）"
    if item.day == today_text:
        return "今天"
    if item.day < today_text:
        return f"{item.day[5:]}（逾期）"
    return item.day[5:]


def _line(
    item: PlanItem, today_text: str, month_key: str, *, notes: bool, numbered: bool = True
) -> str:
    label = _scope_label(item, today_text, month_key)
    text = item.text[:MAX_PROMPT_ITEM_CHARS]
    number = f"[#{item.id}] " if numbered else ""
    parts = [f"- {number}{label} {text}"]
    summary = [f"进度 {item.progress}%"]
    if item.done:
        summary.append(DONE_LABEL)
    parts.append(f"（{'，'.join(summary)}）")
    if notes:
        if item.evaluation:
            parts.append(f" 评价：{item.evaluation[:MAX_PROMPT_NOTE_CHARS]}")
        if item.suggestion:
            parts.append(f" 建议：{item.suggestion[:MAX_PROMPT_NOTE_CHARS]}")
    return "".join(parts)


def _pick(items: list[PlanItem], limit: int) -> list[PlanItem]:
    """逾期的、本月的、今天的优先，其余按日期，凑满条数。"""
    ordered = sorted(items, key=lambda item: (item.scope == "month", item.day, item.id))
    return ordered[:limit]


def plan_counts(items: list[PlanItem], today: date) -> dict[str, int]:
    today_text = today.isoformat()
    month_key = today_text[:7]
    open_day = [item for item in items if not item.done and item.scope != "month"]
    return {
        "today": len([item for item in open_day if item.day == today_text]),
        "overdue": len([item for item in open_day if item.day < today_text]),
        "later": len([item for item in open_day if item.day > today_text]),
        "month": len(
            [
                item
                for item in items
                if not item.done
                and item.scope == "month"
                and (item.month or item.day[:7]) == month_key
            ]
        ),
    }


def build_plan_instructions(store: PlanStore, today: date) -> str:
    """今天 / 逾期 / 之后 / 本月的未完成项，带编号、进度和最近的评价建议。

    读库失败会抛异常，调用方要当作没有计划信息。
    """
    today_text = today.isoformat()
    month_key = today_text[:7]
    items = store.view(today)
    open_items = [item for item in items if not item.done]
    if not open_items:
        return f"{PLAN_HEADING}还没有未完成的计划。"
    counts = plan_counts(items, today)
    lines = [
        f"{PLAN_HEADING}今天是 {today_text}，本月是 {month_key}。",
        f"今天未完成 {counts['today']} 项，逾期未完成 {counts['overdue']} 项，"
        f"之后还有 {counts['later']} 项；本月目标 {counts['month']} 项。",
    ]
    picked = _pick(
        [
            *[item for item in open_items if item.scope == "month"][:3],
            *[item for item in open_items if item.scope != "month" and item.day < today_text][:2],
            *[item for item in open_items if item.scope != "month" and item.day == today_text][:3],
            *[item for item in open_items if item.scope != "month" and item.day > today_text][:3],
        ],
        MAX_PROMPT_ITEMS,
    )
    used = sum(len(line) for line in lines)
    for item in picked:
        line = _line(item, today_text, month_key, notes=True)
        if used + len(line) > MAX_PROMPT_CHARS:
            break
        used += len(line)
        lines.append(line)
    return "\n".join(lines)


def build_plan_text(store: PlanStore, today: date, *, limit: int = 40) -> str:
    """`get_plan` 工具给模型看的计划表：未完成项带编号、进度、评价、建议，再附几条最近完成的。"""
    today_text = today.isoformat()
    month_key = today_text[:7]
    items = store.view(today)
    open_items = [item for item in items if not item.done]
    done_items = sorted(
        [item for item in items if item.done], key=lambda item: (item.day, item.id), reverse=True
    )
    counts = plan_counts(items, today)
    if not items:
        return "学生的学习计划是空的：还没有任何计划项。"
    lines = [
        f"学生的学习计划（今天是 {today_text}，本月是 {month_key}）：",
        f"今天 {counts['today']} 项，逾期 {counts['overdue']} 项，之后 {counts['later']} 项，"
        f"本月目标 {counts['month']} 项；最近完成 {len(done_items)} 项。",
    ]
    if not open_items:
        lines.append("没有未完成的计划。")
    else:
        lines.append("未完成：")
        for item in _pick(open_items, limit):
            lines.append(_line(item, today_text, month_key, notes=True))
    if done_items:
        lines.append("最近完成（不用改）：")
        # 已完成的项不给编号：set_plan 只认未完成项，给了编号反而会让模型以为能改。
        for item in done_items[:6]:
            lines.append(_line(item, today_text, month_key, notes=False, numbered=False))
    if len(open_items) > limit:
        lines.append(f"（还有 {len(open_items) - limit} 项未列出）")
    return "\n".join(lines)


def update_plan_text(item: PlanItem) -> str:
    """`update_plan_item` 的回话：模型下一轮知道自己改成了什么。"""
    pieces = [f"已更新 [#{item.id}] {item.text}：进度 {item.progress}%"]
    if item.done:
        pieces.append(DONE_LABEL)
    if item.evaluation:
        pieces.append(f"评价：{item.evaluation}")
    if item.suggestion:
        pieces.append(f"建议：{item.suggestion}")
    return "，".join(pieces) + "。"
