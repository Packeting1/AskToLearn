"""长期记忆：把值得跨会话记住的事存在本地的 SQLite 文件里。

记忆不是聊天记录：一问一答存在前端（IndexedDB），这里只放少量由模型自己挑出来的事实，
比如常错的知识点、目标院校、答题偏好，下次会话开始时追加到提示词里。

连接的打开方式见 `services/database.py`：每个操作一个连接，多个 store 实例共用同一个文件没问题。
"""

import contextlib
import json
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal, get_args

from asktolearn.services.database import Database

# 一条记忆是一句话。太长会挤掉题目本身，也太难让模型用上。
MAX_NOTE_CHARS = 500
DEFAULT_MAX_NOTES = 50

# habit：做题习惯和常犯的错；confusion：卡点、没听懂的词；other：其余。
NoteKind = Literal["habit", "confusion", "other"]
NOTE_KINDS: tuple[str, ...] = get_args(NoteKind)

_SCHEMA = """
CREATE TABLE IF NOT EXISTS learning_memory (
 note_id INTEGER PRIMARY KEY, status TEXT NOT NULL, evidence TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS forget_metadata AFTER DELETE ON notes BEGIN
    DELETE FROM learning_memory WHERE note_id=OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS reset_metadata AFTER UPDATE OF text ON notes
WHEN NEW.text != OLD.text BEGIN
    DELETE FROM learning_memory WHERE note_id=OLD.id;
END;
-- 早期版本没有唯一约束，旧库里可能已有重复行；不先去重，建唯一索引会失败、后端起不来。
DELETE FROM notes WHERE id NOT IN (SELECT MIN(id) FROM notes GROUP BY text);
CREATE UNIQUE INDEX IF NOT EXISTS notes_text ON notes (text);
"""


def _add_kind_column(connection: sqlite3.Connection) -> None:
    # 新库也会走到这里：不先查列，直接加，已有就忽略，这样两个实例同时迁移也不会冲突。
    try:
        connection.execute("ALTER TABLE notes ADD COLUMN kind TEXT NOT NULL DEFAULT 'other'")
    except sqlite3.OperationalError as error:
        if "duplicate column" not in str(error):
            raise


_COLUMNS = "id, text, created_at, kind"


@dataclass(frozen=True)
class Note:
    id: int
    text: str
    created_at: str
    kind: NoteKind


class MemoryStore:
    """记忆条目。`max_notes` 是条数上限，超了删最旧的。"""

    def __init__(self, path: Path, *, max_notes: int = DEFAULT_MAX_NOTES) -> None:
        self._db = Database(path, _SCHEMA, _add_kind_column)
        self.max_notes = max(1, max_notes)

    def list_notes(self) -> list[Note]:
        """按添加顺序（旧到新）返回全部记忆。"""
        with contextlib.closing(self._db.connect()) as connection:
            rows = connection.execute(f"SELECT {_COLUMNS} FROM notes ORDER BY id").fetchall()
        return [Note(*row) for row in rows]

    def active_notes(self) -> list[Note]:
        with contextlib.closing(self._db.connect()) as connection:
            rows = connection.execute(
                f"SELECT {_COLUMNS} FROM notes WHERE id NOT IN "
                "(SELECT note_id FROM learning_memory "
                "WHERE status IN ('expired','resolved')) ORDER BY id"
            ).fetchall()
        return [Note(*row) for row in rows]

    def set_status(self, note_id: int, status: str, evidence: list[str]) -> str:
        if status not in {"active", "pending", "improving", "resolved", "expired"}:
            return "无效记忆状态。"
        with contextlib.closing(self._db.connect()) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            if not connection.execute("SELECT 1 FROM notes WHERE id=?", (note_id,)).fetchone():
                return "记忆不存在。"
            if evidence:
                if not connection.execute(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='quiz_results'"
                ).fetchone():
                    return "证据编号不存在，未更新。"
                count = connection.execute(
                    "SELECT COUNT(*) FROM quiz_results WHERE tool_call_id IN "
                    "(SELECT value FROM json_each(?))",
                    (json.dumps(evidence),),
                ).fetchone()[0]
                if count != len(set(evidence)):
                    return "证据编号不存在，未更新。"
            connection.execute(
                "INSERT OR REPLACE INTO learning_memory VALUES(?,?,?,?)",
                (note_id, status, json.dumps(evidence), datetime.now(UTC).isoformat()),
            )
        return f"记忆 #{note_id} 已更新为 {status}。"

    def add_note(self, text: str, kind: NoteKind = "other", replaces: int | None = None) -> Note:
        """存一条记忆。内容相同的已经存在时直接返回那一条，不重复记。

        `replaces` 是旧笔记的编号：把那一条改成新的文字和类别（学生的情况变了）。
        编号不存在就当新增；新文字和另一条笔记相同时，旧的并入那一条。
        """
        note_text = _prepare(text, kind)
        created_at = datetime.now(UTC).isoformat(timespec="seconds")
        with contextlib.closing(self._db.connect()) as connection, connection:
            replaced = False
            if replaces is not None:
                replaced = bool(
                    connection.execute(
                        "UPDATE OR IGNORE notes SET text = ?, kind = ? WHERE id = ?",
                        (note_text, kind, replaces),
                    ).rowcount
                )
                if not replaced:
                    connection.execute("DELETE FROM notes WHERE id = ?", (replaces,))
            if not replaced:
                # 先写后读：写锁在 INSERT 时拿并等待。先读再写，升级写锁时会直接报
                # database is locked，也挡不住两个线程同时查到"没有"然后都插入。
                inserted = connection.execute(
                    "INSERT INTO notes (text, created_at, kind) VALUES (?, ?, ?)"
                    " ON CONFLICT (text) DO NOTHING",
                    (note_text, created_at, kind),
                ).rowcount
                if inserted:
                    # 上限到了就淘汰最旧的。记忆只是提示，不该无限增长。
                    connection.execute(
                        "DELETE FROM notes WHERE id NOT IN"
                        " (SELECT id FROM notes ORDER BY id DESC LIMIT ?)",
                        (self.max_notes,),
                    )
            row = connection.execute(
                f"SELECT {_COLUMNS} FROM notes WHERE text = ?", (note_text,)
            ).fetchone()
        return Note(*row)

    def update_note(self, note_id: int, text: str, kind: NoteKind | None = None) -> Note | None:
        """改一条记忆的文字（和类别，不给就不变）；不存在返回 None，和别的笔记重复抛 ValueError。"""
        note_text = _prepare(text, kind or "other")
        with contextlib.closing(self._db.connect()) as connection, connection:
            try:
                updated = connection.execute(
                    "UPDATE notes SET text = ?, kind = COALESCE(?, kind) WHERE id = ?",
                    (note_text, kind, note_id),
                ).rowcount
            except sqlite3.IntegrityError as error:
                raise ValueError("已经有一条相同的记忆") from error
            row = connection.execute(
                f"SELECT {_COLUMNS} FROM notes WHERE id = ?", (note_id,)
            ).fetchone()
        return Note(*row) if updated else None

    def delete_note(self, note_id: int) -> bool:
        """删除一条记忆；不存在时返回 False。"""
        with contextlib.closing(self._db.connect()) as connection, connection:
            cursor = connection.execute("DELETE FROM notes WHERE id = ?", (note_id,))
            return cursor.rowcount > 0

    def clear(self) -> None:
        with contextlib.closing(self._db.connect()) as connection, connection:
            connection.execute("DELETE FROM notes")


def _prepare(text: str, kind: str) -> str:
    """校验并归一化一条记忆的文字。"""
    if kind not in NOTE_KINDS:
        raise ValueError(f"记忆类别只能是 {'、'.join(NOTE_KINDS)}")
    # 连续空白（含换行）折成一个空格：同一条事实用不同换行写出来要认成一条。
    note_text = " ".join(text.split())
    if not note_text:
        raise ValueError("记忆内容不能为空")
    if len(note_text) > MAX_NOTE_CHARS:
        raise ValueError(f"一条记忆最多 {MAX_NOTE_CHARS} 个字")
    return note_text
