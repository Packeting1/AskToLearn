"""学习计划：按天排的待办项，由模型用 `set_plan` 排好，学生自己也能改。

和记忆、学习存储共用同一个 SQLite 文件和开关。
"""

import contextlib
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Annotated

from pydantic import AfterValidator, Field

from asktolearn.services.database import Database

MAX_ITEMS = 300
MAX_TEXT_CHARS = 80
# 已完成的项在计划里再留这么多天。
DONE_KEEP_DAYS = 14


def _check_day(value: str) -> str:
    date.fromisoformat(value)  # 2026-02-30 这类不存在的日子在这里抛 ValueError
    return value


Day = Annotated[str, Field(pattern=r"^\d{4}-\d{2}-\d{2}$"), AfterValidator(_check_day)]
Text = Annotated[str, Field(min_length=1, max_length=MAX_TEXT_CHARS)]


def today_of(local_time: datetime | None) -> date:
    """学生那边的「今天」：取请求带来的本地时间的日期，没有就用服务器本地日期。"""
    return (local_time or datetime.now()).date()


_SCHEMA = """
CREATE TABLE IF NOT EXISTS plan_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    day TEXT NOT NULL,
    text TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
"""

_COLUMNS = "id, day, text, done, created_at"


class PlanFull(Exception):
    pass


@dataclass(frozen=True)
class PlanItem:
    id: int
    day: str
    text: str
    done: bool
    created_at: str


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


class PlanStore:
    def __init__(self, path: Path) -> None:
        self._db = Database(path, _SCHEMA)

    def view(self, today: date) -> list[PlanItem]:
        """全部未完成项，加上最近 `DONE_KEEP_DAYS` 天内完成的，按日期、编号排。"""
        since = (today - timedelta(days=DONE_KEEP_DAYS)).isoformat()
        with contextlib.closing(self._db.connect()) as connection:
            rows = connection.execute(
                f"SELECT {_COLUMNS} FROM plan_items WHERE done = 0 OR day >= ? ORDER BY day, id",
                (since,),
            ).fetchall()
        return [PlanItem(id, day, text, bool(done), at) for id, day, text, done, at in rows]

    def add(self, day: str, text: str) -> PlanItem:
        with contextlib.closing(self._db.connect()) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            (count,) = connection.execute("SELECT COUNT(*) FROM plan_items").fetchone()
            if count >= MAX_ITEMS:
                raise PlanFull
            created_at = _now()
            cursor = connection.execute(
                "INSERT INTO plan_items (day, text, done, created_at) VALUES (?, ?, 0, ?)",
                (day, text, created_at),
            )
        return PlanItem(cursor.lastrowid or 0, day, text, False, created_at)

    def update(
        self,
        item_id: int,
        *,
        done: bool | None = None,
        text: str | None = None,
        day: str | None = None,
    ) -> PlanItem | None:
        changes = {"done": done, "text": text, "day": day}
        given = {name: value for name, value in changes.items() if value is not None}
        with contextlib.closing(self._db.connect()) as connection, connection:
            if given:
                assignments = ", ".join(f"{name} = ?" for name in given)
                connection.execute(
                    f"UPDATE plan_items SET {assignments} WHERE id = ?", (*given.values(), item_id)
                )
            row = connection.execute(
                f"SELECT {_COLUMNS} FROM plan_items WHERE id = ?", (item_id,)
            ).fetchone()
        return PlanItem(row[0], row[1], row[2], bool(row[3]), row[4]) if row else None

    def replace_open(self, entries: list[tuple[str, str]]) -> None:
        """用 (day, text) 列表替换全部未完成项，已完成的保留；总数超上限时先丢最旧的已完成项。"""
        created_at = _now()
        with contextlib.closing(self._db.connect()) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            connection.execute("DELETE FROM plan_items WHERE done = 0")
            connection.execute(
                "DELETE FROM plan_items WHERE id NOT IN"
                " (SELECT id FROM plan_items ORDER BY day DESC, id DESC LIMIT ?)",
                (max(0, MAX_ITEMS - len(entries)),),
            )
            connection.executemany(
                "INSERT INTO plan_items (day, text, done, created_at) VALUES (?, ?, 0, ?)",
                [(day, text, created_at) for day, text in entries],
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
MAX_PROMPT_ITEMS = 8
MAX_PROMPT_CHARS = 600
MAX_PROMPT_ITEM_CHARS = 40
PLAN_HEADING = "学生的学习计划："


def build_plan_instructions(store: PlanStore, today: date) -> str:
    """今天未完成的、逾期未完成的、接下来的几项；读库失败会抛异常，调用方要当作没有计划信息。"""
    today_text = today.isoformat()
    open_items = [item for item in store.view(today) if not item.done]
    due = [item for item in open_items if item.day == today_text]
    overdue = [item for item in open_items if item.day < today_text]
    later = [item for item in open_items if item.day > today_text]
    if not open_items:
        return f"{PLAN_HEADING}还没有未完成的计划。"
    lines = [
        PLAN_HEADING,
        f"今天未完成 {len(due)} 项，逾期未完成 {len(overdue)} 项，之后还有 {len(later)} 项。",
    ]
    # 逾期的最该先提，其次今天，最后是后面的；各自按日期顺序，凑满条数或字数就停。
    picked = [*overdue[:2], *due[:3], *later[:3]][:MAX_PROMPT_ITEMS]
    used = sum(len(line) for line in lines)
    for item in sorted(picked, key=lambda i: (i.day, i.id)):
        text = item.text[:MAX_PROMPT_ITEM_CHARS]
        label = (
            "今天"
            if item.day == today_text
            else item.day[5:] + ("（逾期）" if item.day < today_text else "")
        )
        line = f"- {label} {text}"
        if used + len(line) > MAX_PROMPT_CHARS:
            break
        used += len(line)
        lines.append(line)
    return "\n".join(lines)
