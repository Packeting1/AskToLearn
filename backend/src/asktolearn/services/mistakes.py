"""错题本：答错的题连同题目一起存，重做答对就算攻克。

题目只在对话历史里，历史可能被删，所以错题把题干、选项、正确答案和解析一起存下来。
主键是出题工具调用的 `tool_call_id`，和 `quiz_results` 一样靠主键冲突保证幂等。

写入发生在"记一次作答"的事务里（见 `services/learning.py`），所以 `add` / `get` / `resolve`
收的是外部给的连接；读列表和删除自己开连接。
"""

import contextlib
import json
import sqlite3
from dataclasses import dataclass
from datetime import datetime
from typing import cast

from asktolearn.services.concepts import QuizSnapshot, TextMistake
from asktolearn.services.database import Database
from asktolearn.services.learning_time import iso

MAX_MISTAKES = 500

SCHEMA = """
-- 答错的题连同题目一起存：题目只在对话历史里，历史可能被删。主键同 quiz_results，所以同样幂等。
CREATE TABLE IF NOT EXISTS mistakes (
    tool_call_id TEXT PRIMARY KEY,
    concept TEXT NOT NULL,
    question TEXT NOT NULL,
    options TEXT NOT NULL,
    answer INTEGER NOT NULL,
    choice INTEGER NOT NULL,
    explanation TEXT NOT NULL,
    at TEXT NOT NULL,
    resolved_at TEXT
);
"""

MISTAKE_COLUMNS = (
    "tool_call_id, concept, question, options, answer, choice, explanation, at, resolved_at"
)


@dataclass(frozen=True)
class Mistake:
    id: str  # 就是出题工具调用的 tool_call_id
    concept: str
    question: str
    options: list[str]
    # 选择题是选项下标；主观题（批改出来的错题）是 {"text": ...}。
    answer: int | dict[str, str]
    choice: int | dict[str, str]
    explanation: str
    at: str
    resolved_at: str | None
    # 题库里的题目 id；聊天里自编的题没有，接口层按 tool_call_id 尽量补上。
    question_id: str | None = None


def _given(value: object) -> int | dict[str, str]:
    """错题里学生答的是什么：选择题存下标，主观题存 `{"text": ...}` 的 JSON。"""
    if isinstance(value, int):
        return value
    try:
        parsed = json.loads(value) if isinstance(value, str) else None
    except ValueError:
        parsed = None
    if isinstance(parsed, dict):
        return {str(key): str(item) for key, item in cast("dict[object, object]", parsed).items()}
    return {"text": ""}


def _mistake(row: sqlite3.Row) -> Mistake:
    """按列名取值：错题的列是几段文字的混合，靠位置下标读太容易读错。"""
    return Mistake(
        id=str(row["tool_call_id"]),
        concept=str(row["concept"]),
        question=str(row["question"]),
        options=json.loads(row["options"]),
        answer=_given(row["answer"]),
        choice=_given(row["choice"]),
        explanation=str(row["explanation"] or ""),
        at=str(row["at"]),
        resolved_at=row["resolved_at"],
    )


class MistakeStore:
    def __init__(self, db: Database) -> None:
        self._db = db

    def add(
        self,
        connection: sqlite3.Connection,
        tool_call_id: str,
        concept: str,
        *,
        snapshot: QuizSnapshot | None = None,
        text_mistake: TextMistake | None = None,
        at: datetime,
    ) -> None:
        """把一道答错的题记进错题本；`snapshot` 优先，没有就记主观题的文字版本。

        `concept` 用展示名（第一次见到的写法），错题本里给人看。
        """
        if snapshot is not None:
            row: tuple[object, ...] = (
                snapshot.question,
                json.dumps(snapshot.options, ensure_ascii=False),
                snapshot.answer,
                snapshot.choice,
                snapshot.explanation,
            )
        elif text_mistake is not None:
            # 主观题没有选项：答案和学生所答都是 {"text": ...}，`_given` 读得出来。
            row = (
                text_mistake.question,
                "[]",
                json.dumps({"text": text_mistake.answer}, ensure_ascii=False),
                json.dumps({"text": text_mistake.choice}, ensure_ascii=False),
                text_mistake.explanation,
            )
        else:
            return
        connection.execute(
            f"INSERT INTO mistakes ({MISTAKE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)",
            (tool_call_id, concept, *row, iso(at)),
        )
        connection.execute(
            "DELETE FROM mistakes WHERE rowid NOT IN"
            " (SELECT rowid FROM mistakes ORDER BY rowid DESC LIMIT ?)",
            (MAX_MISTAKES,),
        )

    def get(self, connection: sqlite3.Connection, mistake_id: str) -> sqlite3.Row | None:
        """读一道错题的原文（重做时要用）；按列名取值。"""
        connection.row_factory = sqlite3.Row
        return connection.execute(
            "SELECT concept, question, options, answer, explanation FROM mistakes"
            " WHERE tool_call_id = ?",
            (mistake_id,),
        ).fetchone()

    def resolve(self, connection: sqlite3.Connection, mistake_id: str, moment: datetime) -> None:
        """标成已攻克；已经是攻克状态的不改时间。"""
        connection.execute(
            "UPDATE mistakes SET resolved_at = COALESCE(resolved_at, ?) WHERE tool_call_id = ?",
            (iso(moment), mistake_id),
        )

    def counts(self, connection: sqlite3.Connection) -> tuple[int, int]:
        """(错题总数, 还没攻克的)。"""
        (total,) = connection.execute("SELECT COUNT(*) FROM mistakes").fetchone()
        (open_total,) = connection.execute(
            "SELECT COUNT(*) FROM mistakes WHERE resolved_at IS NULL"
        ).fetchone()
        return total, open_total

    def mistakes(self, limit: int) -> list[Mistake]:
        """没攻克的在前，各自按时间新的在前。"""
        with contextlib.closing(self._db.connect()) as connection:
            connection.row_factory = sqlite3.Row
            rows = connection.execute(
                f"SELECT {MISTAKE_COLUMNS} FROM mistakes"
                " ORDER BY resolved_at IS NOT NULL, at DESC, rowid DESC LIMIT ?",
                (limit,),
            ).fetchall()
        return [_mistake(row) for row in rows]

    def open_mistakes(self) -> int:
        with contextlib.closing(self._db.connect()) as connection:
            (total,) = connection.execute(
                "SELECT COUNT(*) FROM mistakes WHERE resolved_at IS NULL"
            ).fetchone()
        return total

    def delete(self, mistake_id: str) -> bool:
        with contextlib.closing(self._db.connect()) as connection, connection:
            return (
                connection.execute(
                    "DELETE FROM mistakes WHERE tool_call_id = ?", (mistake_id,)
                ).rowcount
                > 0
            )
