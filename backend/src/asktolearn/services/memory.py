"""长期记忆：把值得跨会话记住的事存在本地的 SQLite 文件里。

记忆不是聊天记录：一问一答存在前端（IndexedDB），这里只放少量由模型自己挑出来的事实，
比如常错的知识点、目标院校、答题偏好，下次会话开始时追加到提示词里。

每个操作自己开一个连接、用完就关。配置页保存会重建 `Services`，同时存在多个 store 实例
指向同一个文件是正常的；共享连接反而会在多个实例、多个线程之间互相干扰。
"""

import contextlib
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

# 一条记忆是一句话。太长会挤掉题目本身，也太难让模型用上。
MAX_NOTE_CHARS = 500
DEFAULT_MAX_NOTES = 50

_SCHEMA = """
CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL
)
"""


@dataclass(frozen=True)
class Note:
    id: int
    text: str
    created_at: str


class MemoryStore:
    """记忆条目。`max_notes` 是条数上限，超了删最旧的。"""

    def __init__(self, path: Path, *, max_notes: int = DEFAULT_MAX_NOTES) -> None:
        self.path = path
        self.max_notes = max(1, max_notes)

    def _connect(self) -> sqlite3.Connection:
        # 目录不存在时（首次启动）先建出来；SQLite 自己不会建目录。
        self.path.parent.mkdir(parents=True, exist_ok=True)
        # 配置页保存后可能同时有新旧两个 store 在写同一个文件，等锁比直接报 database is locked 好。
        connection = sqlite3.connect(self.path, timeout=5.0)
        connection.execute(_SCHEMA)
        connection.commit()
        return connection

    def list_notes(self) -> list[Note]:
        """按添加顺序（旧到新）返回全部记忆。"""
        with contextlib.closing(self._connect()) as connection:
            rows = connection.execute(
                "SELECT id, text, created_at FROM notes ORDER BY id"
            ).fetchall()
        return [Note(id=row[0], text=row[1], created_at=row[2]) for row in rows]

    def add_note(self, text: str) -> Note:
        """存一条记忆。内容相同的已经存在时直接返回那一条，不重复记。"""
        note_text = _normalize(text)
        if not note_text:
            raise ValueError("记忆内容不能为空")
        if len(note_text) > MAX_NOTE_CHARS:
            raise ValueError(f"一条记忆最多 {MAX_NOTE_CHARS} 个字")
        created_at = datetime.now(UTC).isoformat(timespec="seconds")
        with contextlib.closing(self._connect()) as connection, connection:
            existing = connection.execute(
                "SELECT id, text, created_at FROM notes WHERE text = ?", (note_text,)
            ).fetchone()
            if existing is not None:
                return Note(id=existing[0], text=existing[1], created_at=existing[2])
            cursor = connection.execute(
                "INSERT INTO notes (text, created_at) VALUES (?, ?)", (note_text, created_at)
            )
            note_id = cursor.lastrowid
            if note_id is None:  # 不可能发生，只是让类型窄下来
                raise RuntimeError("SQLite 没有返回新记忆的 id")
            # 上限到了就淘汰最旧的。记忆只是提示，不该无限增长。
            connection.execute(
                "DELETE FROM notes WHERE id NOT IN (SELECT id FROM notes ORDER BY id DESC LIMIT ?)",
                (self.max_notes,),
            )
        return Note(id=note_id, text=note_text, created_at=created_at)

    def delete_note(self, note_id: int) -> bool:
        """删除一条记忆；不存在时返回 False。"""
        with contextlib.closing(self._connect()) as connection, connection:
            cursor = connection.execute("DELETE FROM notes WHERE id = ?", (note_id,))
            return cursor.rowcount > 0

    def clear(self) -> None:
        with contextlib.closing(self._connect()) as connection, connection:
            connection.execute("DELETE FROM notes")


def _normalize(text: str) -> str:
    # 连续空白（含换行）折成一个空格：同一条事实用不同换行写出来要认成一条。
    return " ".join(text.split())
