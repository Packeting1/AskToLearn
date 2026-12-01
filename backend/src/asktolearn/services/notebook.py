"""笔记本：学生收藏的回答片段。

和记忆、学习存储共用同一个 SQLite 文件和开关。来源只记会话 id 和标题：会话本身存在各台设备本机，
后端没有它的内容，本机有这个会话才能跳回去。
"""

import contextlib
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from asktolearn.services.database import Database

MAX_ITEMS = 500
LIST_LIMIT = 200
MAX_TEXT_CHARS = 4000
MAX_NOTE_CHARS = 500
MAX_TITLE_CHARS = 100

_SCHEMA = """
CREATE TABLE IF NOT EXISTS bookmarks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    note TEXT NOT NULL,
    conversation_id TEXT,
    message_id TEXT,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL
);
"""

_COLUMNS = "id, text, note, conversation_id, message_id, title, created_at"


class NotebookFull(Exception):
    pass


@dataclass(frozen=True)
class Bookmark:
    id: int
    text: str
    note: str
    conversation_id: str | None
    message_id: str | None
    title: str
    created_at: str


class NotebookStore:
    def __init__(self, path: Path) -> None:
        self._db = Database(path, _SCHEMA)

    def add(
        self,
        text: str,
        note: str = "",
        *,
        conversation_id: str | None = None,
        message_id: str | None = None,
        title: str = "",
    ) -> tuple[Bookmark, bool]:
        """收藏一段文字，返回 (条目, 是否新增)。

        同一会话里收藏过同样的文字就返回旧的那一条；满了抛 `NotebookFull`。"""
        with contextlib.closing(self._db.connect()) as connection, connection:
            # 先拿写锁再查：两个线程同时收藏同一段，不会都查到"没有"然后都插入。
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute(
                f"SELECT {_COLUMNS} FROM bookmarks WHERE text = ? AND conversation_id IS ?",
                (text, conversation_id),
            ).fetchone()
            if row is not None:
                return Bookmark(*row), False
            (count,) = connection.execute("SELECT COUNT(*) FROM bookmarks").fetchone()
            if count >= MAX_ITEMS:
                raise NotebookFull
            created_at = datetime.now(UTC).isoformat(timespec="seconds")
            cursor = connection.execute(
                "INSERT INTO bookmarks (text, note, conversation_id, message_id, title, created_at)"
                " VALUES (?, ?, ?, ?, ?, ?)",
                (text, note, conversation_id, message_id, title, created_at),
            )
        return Bookmark(
            cursor.lastrowid or 0, text, note, conversation_id, message_id, title, created_at
        ), True

    def search(self, query: str = "") -> list[Bookmark]:
        """新的在前，最多 `LIST_LIMIT` 条；`query` 在文字、批注、标题里做子串匹配。"""
        pattern = "%" + query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        with contextlib.closing(self._db.connect()) as connection:
            rows = connection.execute(
                f"SELECT {_COLUMNS} FROM bookmarks WHERE text LIKE ?1 ESCAPE '\\'"
                " OR note LIKE ?1 ESCAPE '\\' OR title LIKE ?1 ESCAPE '\\'"
                " ORDER BY id DESC LIMIT ?2",
                (pattern, LIST_LIMIT),
            ).fetchall()
        return [Bookmark(*row) for row in rows]

    def set_note(self, bookmark_id: int, note: str) -> Bookmark | None:
        with contextlib.closing(self._db.connect()) as connection, connection:
            connection.execute("UPDATE bookmarks SET note = ? WHERE id = ?", (note, bookmark_id))
            row = connection.execute(
                f"SELECT {_COLUMNS} FROM bookmarks WHERE id = ?", (bookmark_id,)
            ).fetchone()
        return Bookmark(*row) if row else None

    def delete(self, bookmark_id: int) -> bool:
        with contextlib.closing(self._db.connect()) as connection, connection:
            return (
                connection.execute("DELETE FROM bookmarks WHERE id = ?", (bookmark_id,)).rowcount
                > 0
            )

    def clear(self) -> None:
        with contextlib.closing(self._db.connect()) as connection, connection:
            connection.execute("DELETE FROM bookmarks")
