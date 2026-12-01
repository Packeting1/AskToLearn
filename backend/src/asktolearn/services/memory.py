"""长期记忆：把值得跨会话记住的事存在本地的 SQLite 文件里。

记忆不是聊天记录：一问一答存在前端（IndexedDB），这里只放少量由模型自己挑出来的事实，
比如常错的知识点、目标院校、答题偏好，下次会话开始时追加到提示词里。

连接的打开方式见 `services/database.py`：每个操作一个连接，多个 store 实例共用同一个文件没问题。
"""

import contextlib
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from asktolearn.services.database import Database

# 一条记忆是一句话。太长会挤掉题目本身，也太难让模型用上。
MAX_NOTE_CHARS = 500
DEFAULT_MAX_NOTES = 50

_SCHEMA = """
CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL
);
-- 早期版本没有唯一约束，旧库里可能已有重复行；不先去重，建唯一索引会失败、后端起不来。
DELETE FROM notes WHERE id NOT IN (SELECT MIN(id) FROM notes GROUP BY text);
CREATE UNIQUE INDEX IF NOT EXISTS notes_text ON notes (text);
"""


@dataclass(frozen=True)
class Note:
    id: int
    text: str
    created_at: str


class MemoryStore:
    """记忆条目。`max_notes` 是条数上限，超了删最旧的。"""

    def __init__(self, path: Path, *, max_notes: int = DEFAULT_MAX_NOTES) -> None:
        self._db = Database(path, _SCHEMA)
        self.max_notes = max(1, max_notes)

    def list_notes(self) -> list[Note]:
        """按添加顺序（旧到新）返回全部记忆。"""
        with contextlib.closing(self._db.connect()) as connection:
            rows = connection.execute(
                "SELECT id, text, created_at FROM notes ORDER BY id"
            ).fetchall()
        return [Note(*row) for row in rows]

    def add_note(self, text: str) -> Note:
        """存一条记忆。内容相同的已经存在时直接返回那一条，不重复记。"""
        note_text = _normalize(text)
        if not note_text:
            raise ValueError("记忆内容不能为空")
        if len(note_text) > MAX_NOTE_CHARS:
            raise ValueError(f"一条记忆最多 {MAX_NOTE_CHARS} 个字")
        created_at = datetime.now(UTC).isoformat(timespec="seconds")
        with contextlib.closing(self._db.connect()) as connection, connection:
            # 先写后读：写锁在 INSERT 时拿并等待。先读再写，升级写锁时会直接报
            # database is locked，也挡不住两个线程同时查到"没有"然后都插入。
            inserted = connection.execute(
                "INSERT INTO notes (text, created_at) VALUES (?, ?) ON CONFLICT (text) DO NOTHING",
                (note_text, created_at),
            ).rowcount
            if inserted:
                # 上限到了就淘汰最旧的。记忆只是提示，不该无限增长。
                connection.execute(
                    "DELETE FROM notes WHERE id NOT IN"
                    " (SELECT id FROM notes ORDER BY id DESC LIMIT ?)",
                    (self.max_notes,),
                )
            row = connection.execute(
                "SELECT id, text, created_at FROM notes WHERE text = ?", (note_text,)
            ).fetchone()
        return Note(*row)

    def delete_note(self, note_id: int) -> bool:
        """删除一条记忆；不存在时返回 False。"""
        with contextlib.closing(self._db.connect()) as connection, connection:
            cursor = connection.execute("DELETE FROM notes WHERE id = ?", (note_id,))
            return cursor.rowcount > 0

    def clear(self) -> None:
        with contextlib.closing(self._db.connect()) as connection, connection:
            connection.execute("DELETE FROM notes")


def _normalize(text: str) -> str:
    # 连续空白（含换行）折成一个空格：同一条事实用不同换行写出来要认成一条。
    return " ".join(text.split())
