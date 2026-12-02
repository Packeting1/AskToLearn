"""知识点掌握度：`concepts` / `quiz_results` 两张表，以及 FSRS 的排期更新。

一次作答先写 `quiz_results`（幂等靠 `tool_call_id` 主键），再按 FSRS-5 更新 `concepts`。
答错的那道题还要进错题本，但错题本归 `services/mistakes.py` 管；两次写入要在同一个事务里，
所以 `insert_result` / `apply_review` 收的是外部给的连接，由门面（`services/learning.py`）
按顺序调用，中间再插一次错题本的写入。

读写失败（磁盘满、文件被占用）直接抛 `sqlite3.Error` / `OSError`：这里不吞，
由调用方决定降级方式（注入提示词时丢掉，写入时告诉模型"这次没记上"）。
"""

import contextlib
import json
import sqlite3
import unicodedata
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from asktolearn.services import fsrs
from asktolearn.services.database import Database
from asktolearn.services.learning_time import iso

# 答对但超过这个耗时按 Hard 算：记得，但不牢。
SLOW_MS = 90_000
MAX_CONCEPT_CHARS = 30
MAX_QUIZ_RESULTS = 2000

SCHEMA = """
CREATE TABLE IF NOT EXISTS concepts (
    name TEXT PRIMARY KEY,
    display TEXT NOT NULL,
    attempts INTEGER NOT NULL,
    correct INTEGER NOT NULL,
    streak INTEGER NOT NULL,
    last_at TEXT NOT NULL,
    due_at TEXT NOT NULL,
    stability REAL NOT NULL,
    difficulty REAL NOT NULL
);
-- 作答记录只用来保证幂等，也保留着被删掉的知识点的记录：删了的知识点不会因为历史重发而复活。
-- 题目快照让 /learning/answers 能看到当时的题面；老库里的行这几列是空的。
CREATE TABLE IF NOT EXISTS quiz_results (
    tool_call_id TEXT PRIMARY KEY,
    concept TEXT NOT NULL,
    correct INTEGER NOT NULL,
    elapsed_ms INTEGER,
    at TEXT NOT NULL,
    question TEXT,
    options TEXT,
    answer INTEGER,
    choice INTEGER,
    explanation TEXT
);
"""

_CONCEPT_COLUMNS = "name, display, attempts, correct, streak, last_at, due_at, stability"
_QUIZ_SNAPSHOT_COLUMNS = "question, options, answer, choice, explanation"


@dataclass(frozen=True)
class Concept:
    name: str  # 规范化后的名字，主键
    display: str  # 第一次见到时的写法
    attempts: int
    correct: int
    streak: int  # 连续答对数；0 说明最近一次答错
    last_at: str  # UTC ISO 时间，同一格式所以可以直接按字符串比较
    due_at: str
    stability: float  # 天
    retrievability: float  # 此刻记得的概率 0~1，读的时候现算，不入库


@dataclass(frozen=True)
class AddedConcept:
    name: str
    display: str
    created: bool  # False：早就在表里，只是把复习提前到了现在


@dataclass(frozen=True)
class LearningStats:
    attempts: int
    correct: int
    concepts: int


@dataclass(frozen=True)
class QuizSnapshot:
    """一道题的快照：题干、选项、正确答案、学生所选、解析。

    每次作答都存一份（答错的还会同时进错题本），所以对话历史被删掉之后仍能回看当时做的是什么题。
    """

    question: str
    options: list[str]
    answer: int
    choice: int
    explanation: str


@dataclass(frozen=True)
class TextMistake:
    """主观题的错题：题干、参考答案、学生答案都是成段的文字，不是选项下标。"""

    question: str
    answer: str
    choice: str
    explanation: str


def normalize_concept(name: str) -> str:
    """同一个知识点的不同写法（全角、大小写、多余空白）归成同一个键。"""
    return " ".join(unicodedata.normalize("NFKC", name).split()).lower()


def concept_names(concept: str) -> tuple[str, str]:
    """把学生看到的写法变成 (规范名, 展示名)，顺便校验长度；不合格抛 `ValueError`。"""
    display = " ".join(concept.split())
    name = normalize_concept(concept)
    if not name:
        raise ValueError("知识点名不能为空")
    if len(display) > MAX_CONCEPT_CHARS:
        raise ValueError(f"知识点名最多 {MAX_CONCEPT_CHARS} 个字")
    return name, display


def _migrate_boxes(connection: sqlite3.Connection) -> None:
    """Leitner 盒子 -> FSRS：老库的 `concepts` 有 `box` 列、没有稳定度和难度。

    SQLite 去不掉 NOT NULL 的列，只能重建表。盒子对应的间隔（0、1、2、4、7、15、30 天）当作
    初始稳定度，难度取中值，`due_at` 不动。先拿写锁再查列：同时迁移时后到的看到的已是新表。
    """
    connection.execute("BEGIN IMMEDIATE")
    try:
        columns = {row[1] for row in connection.execute("PRAGMA table_info(concepts)")}
        if "box" in columns:
            connection.execute(
                "CREATE TABLE concepts_new (name TEXT PRIMARY KEY, display TEXT NOT NULL,"
                " attempts INTEGER NOT NULL, correct INTEGER NOT NULL, streak INTEGER NOT NULL,"
                " last_at TEXT NOT NULL, due_at TEXT NOT NULL,"
                " stability REAL NOT NULL, difficulty REAL NOT NULL)"
            )
            connection.execute(
                "INSERT INTO concepts_new SELECT name, display, attempts, correct, streak,"
                " last_at, due_at, CASE box WHEN 1 THEN 1.0 WHEN 2 THEN 2.0 WHEN 3 THEN 4.0"
                " WHEN 4 THEN 7.0 WHEN 5 THEN 15.0 WHEN 6 THEN 30.0 ELSE ? END, 5.0 FROM concepts",
                (fsrs.MIN_STABILITY,),
            )
            connection.execute("DROP TABLE concepts")
            connection.execute("ALTER TABLE concepts_new RENAME TO concepts")
        connection.commit()
    except sqlite3.Error:
        connection.rollback()
        raise


def _migrate_quiz_snapshots(connection: sqlite3.Connection) -> None:
    """老库的 quiz_results 没有题目快照列，补上；这几列允许为空，老行照样读得出来。"""
    connection.execute("BEGIN IMMEDIATE")
    try:
        columns = {row[1] for row in connection.execute("PRAGMA table_info(quiz_results)")}
        for name, kind in (
            ("question", "TEXT"),
            ("options", "TEXT"),
            ("answer", "INTEGER"),
            ("choice", "INTEGER"),
            ("explanation", "TEXT"),
        ):
            if name not in columns:
                connection.execute(f"ALTER TABLE quiz_results ADD COLUMN {name} {kind}")
        connection.commit()
    except sqlite3.Error:
        connection.rollback()
        raise


def migrate(connection: sqlite3.Connection) -> None:
    _migrate_boxes(connection)
    _migrate_quiz_snapshots(connection)


def _rating(correct: bool, elapsed_ms: int | None) -> fsrs.Rating:
    if not correct:
        return fsrs.Rating.AGAIN
    return fsrs.Rating.HARD if elapsed_ms is not None and elapsed_ms > SLOW_MS else fsrs.Rating.GOOD


class ConceptStore:
    """知识点与作答记录。

    `insert_result` / `apply_review` 收的是连接：门面要在同一个事务里先记作答、再（答错时）
    写错题本、最后更新掌握度。其余方法自己开连接。
    """

    def __init__(self, db: Database) -> None:
        self._db = db

    def insert_result(
        self,
        connection: sqlite3.Connection,
        tool_call_id: str,
        name: str,
        correct: bool,
        elapsed_ms: int | None,
        moment: datetime,
        snapshot: QuizSnapshot | None,
    ) -> bool:
        """写一条作答记录；这个 `tool_call_id` 已经记过就什么都不改，返回 False。

        `name` 要用 `concept_names` 得到的规范名。先写后读：INSERT 先拿到写锁，后面读到的
        概念行不会被别的线程改掉。整段历史每轮都会重发，所以幂等靠主键冲突，不靠先查后写。
        """
        inserted = connection.execute(
            "INSERT INTO quiz_results (tool_call_id, concept, correct, elapsed_ms, at,"
            f" {_QUIZ_SNAPSHOT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
            " ON CONFLICT (tool_call_id) DO NOTHING",
            (
                tool_call_id,
                name,
                correct,
                elapsed_ms,
                iso(moment),
                *(
                    (
                        snapshot.question,
                        json.dumps(snapshot.options, ensure_ascii=False),
                        snapshot.answer,
                        snapshot.choice,
                        snapshot.explanation,
                    )
                    if snapshot is not None
                    else (None, None, None, None, None)
                ),
            ),
        ).rowcount
        if not inserted:
            return False
        connection.execute(
            "DELETE FROM quiz_results WHERE rowid NOT IN"
            " (SELECT rowid FROM quiz_results ORDER BY rowid DESC LIMIT ?)",
            (MAX_QUIZ_RESULTS,),
        )
        return True

    def apply_review(
        self,
        connection: sqlite3.Connection,
        name: str,
        display: str,
        correct: bool,
        elapsed_ms: int | None,
        moment: datetime,
        rating: fsrs.Rating | None = None,
    ) -> None:
        """按这次作答更新知识点的稳定度、难度和下次复习时间（FSRS-5）。"""
        row = connection.execute(
            "SELECT attempts, correct, streak, last_at, stability, difficulty"
            " FROM concepts WHERE name = ?",
            (name,),
        ).fetchone()
        grade = rating if rating is not None else _rating(correct, elapsed_ms)
        if row is None:
            attempts, right, streak = 0, 0, 0
            memory = fsrs.first_review(grade)
        else:
            attempts, right, streak, last_at, stability, difficulty = row
            since = moment.astimezone(UTC) - datetime.fromisoformat(last_at)
            elapsed_days = since.total_seconds() / 86400
            memory = fsrs.review(fsrs.Memory(stability, difficulty), grade, elapsed_days)
        attempts += 1
        right += correct
        streak = streak + 1 if correct else 0
        due = moment + timedelta(days=fsrs.interval_days(memory.stability))
        connection.execute(
            "INSERT INTO concepts (name, display, attempts, correct, streak, last_at, due_at,"
            " stability, difficulty) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
            " ON CONFLICT (name) DO UPDATE SET attempts = excluded.attempts,"
            " correct = excluded.correct, streak = excluded.streak, last_at = excluded.last_at,"
            " due_at = excluded.due_at, stability = excluded.stability,"
            " difficulty = excluded.difficulty",
            (
                name,
                display,
                attempts,
                right,
                streak,
                iso(moment),
                iso(due),
                memory.stability,
                memory.difficulty,
            ),
        )

    def _concepts(
        self, where: str, order: str, params: tuple[object, ...], now: datetime | None
    ) -> list[Concept]:
        moment = (now or datetime.now(UTC)).astimezone(UTC)
        with contextlib.closing(self._db.connect()) as connection:
            rows = connection.execute(
                f"SELECT {_CONCEPT_COLUMNS} FROM concepts WHERE {where} ORDER BY {order} LIMIT ?",
                params,
            ).fetchall()
        return [
            Concept(
                *row,
                retrievability=fsrs.retrievability(
                    (moment - datetime.fromisoformat(row[5])).total_seconds() / 86400, row[7]
                ),
            )
            for row in rows
        ]

    def due(self, limit: int, now: datetime | None = None) -> list[Concept]:
        """该复习的知识点，到期最久的在前。"""
        return self._concepts(
            "due_at <= ?", "due_at, name", (iso(now or datetime.now(UTC)), limit), now
        )

    def due_total(self, now: datetime | None = None) -> int:
        with contextlib.closing(self._db.connect()) as connection:
            (total,) = connection.execute(
                "SELECT COUNT(*) FROM concepts WHERE due_at <= ?", (iso(now or datetime.now(UTC)),)
            ).fetchone()
        return total

    def weak(self, limit: int, now: datetime | None = None) -> list[Concept]:
        """作答不少而正确率低的，或者最近一次刚答错的；正确率低的在前。"""
        return self._concepts(
            # 手动加入复习的知识点 streak 也是 0，但没做过题，不算「刚答错」。
            "(attempts >= 2 AND correct * 1.0 / attempts < 0.6) OR (attempts > 0 AND streak = 0)",
            "correct * 1.0 / attempts, last_at DESC, name",
            (limit,),
            now,
        )

    def recent(self, limit: int, now: datetime | None = None) -> list[Concept]:
        return self._concepts("1", "last_at DESC, name", (limit,), now)

    def stats(self) -> LearningStats:
        with contextlib.closing(self._db.connect()) as connection:
            row = connection.execute(
                "SELECT COALESCE(SUM(attempts), 0), COALESCE(SUM(correct), 0), COUNT(*)"
                " FROM concepts"
            ).fetchone()
        return LearningStats(*row)

    def add_for_review(self, concept: str, now: datetime | None = None) -> AddedConcept:
        """学生手动要求复习：新知识点今天到期，已有的只把到期时间提前到现在。

        新知识点按「第一次就答错」的稳定度起步（学生是因为没把握才加的），统计从 0 开始；
        已有的不碰作答统计和稳定度，也不会把更早的到期时间往后推。名字不合格抛 `ValueError`。
        """
        name, display = concept_names(concept)
        moment = iso((now or datetime.now(UTC)).astimezone(UTC))
        memory = fsrs.first_review(fsrs.Rating.AGAIN)
        with contextlib.closing(self._db.connect()) as connection, connection:
            created = connection.execute(
                "INSERT INTO concepts (name, display, attempts, correct, streak, last_at, due_at,"
                " stability, difficulty) VALUES (?, ?, 0, 0, 0, ?, ?, ?, ?)"
                " ON CONFLICT (name) DO NOTHING",
                (name, display, moment, moment, memory.stability, memory.difficulty),
            ).rowcount
            if not created:
                connection.execute(
                    "UPDATE concepts SET due_at = MIN(due_at, ?) WHERE name = ?", (moment, name)
                )
            (stored,) = connection.execute(
                "SELECT display FROM concepts WHERE name = ?", (name,)
            ).fetchone()
        return AddedConcept(name, stored, bool(created))

    def delete_concept(self, name: str) -> bool:
        with contextlib.closing(self._db.connect()) as connection, connection:
            return (
                connection.execute(
                    "DELETE FROM concepts WHERE name = ?", (normalize_concept(name),)
                ).rowcount
                > 0
            )
