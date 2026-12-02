"""学习存储：知识点掌握度（FSRS 间隔复习）、错题本和学生画像。

和长期记忆共用开关与 SQLite 文件（`memory_enabled` / `memory_path`），表不同。
连接的打开方式见 `services/database.py`。

读写失败（磁盘满、文件被占用）直接抛 `sqlite3.Error` / `OSError`：这里不吞，
由调用方决定降级方式（注入提示词时丢掉，写入时告诉模型"这次没记上"）。
"""

import contextlib
import json
import re
import sqlite3
import unicodedata
import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any, cast

from asktolearn.services import fsrs
from asktolearn.services.database import Database

# 答对但超过这个耗时按 Hard 算：记得，但不牢。
SLOW_MS = 90_000
MAX_CONCEPT_CHARS = 30
MAX_PROFILE_CHARS = 200
MAX_QUIZ_RESULTS = 2000
MAX_MISTAKES = 500

# 学习分析的时间窗口和门槛。
INSIGHT_DAYS = 30
INSIGHT_MIN_ATTEMPTS = 2
WEAKEST_LIMIT = 5
SLOWEST_LIMIT = 3

# 画像的固定键，顺序就是展示和追问的顺序。
PROFILE_KEYS = {
    "goal": "目标院校与专业",
    "exam_date": "考试时间",
    "stage": "当前阶段",
    "subjects": "报考科目",
    "study_hours": "每天学习时长",
    "level": "各科基础",
    "style": "喜欢的讲法",
}

_SCHEMA = """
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
CREATE TABLE IF NOT EXISTS profile (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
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


_CONCEPT_COLUMNS = "name, display, attempts, correct, streak, last_at, due_at, stability"
_MISTAKE_COLUMNS = (
    "tool_call_id, concept, question, options, answer, choice, explanation, at, resolved_at"
)
_QUIZ_SNAPSHOT_COLUMNS = "question, options, answer, choice, explanation"
_ANSWER_COLUMNS = (
    "r.tool_call_id, COALESCE(c.display, r.concept), r.correct, r.elapsed_ms, r.at,"
    " r.question, r.options, r.answer, r.choice, r.explanation"
)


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


def _migrate(connection: sqlite3.Connection) -> None:
    _migrate_boxes(connection)
    _migrate_quiz_snapshots(connection)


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


@dataclass(frozen=True)
class AnswerRecord:
    """一条作答记录；老库没有快照，题目相关的几项是 None。"""

    id: str  # 就是出题工具调用的 tool_call_id
    concept: str
    correct: bool
    elapsed_ms: int | None
    at: str
    question: str | None
    options: list[str] | None
    answer: int | None
    choice: int | None
    explanation: str | None


@dataclass(frozen=True)
class DayActivity:
    date: str  # 学生时区里的一天
    attempts: int
    correct: int


@dataclass(frozen=True)
class ConceptStat:
    concept: str
    attempts: int
    correct: int


@dataclass(frozen=True)
class SlowConcept:
    concept: str
    attempts: int
    avg_elapsed_ms: int


@dataclass(frozen=True)
class Insights:
    days: list[DayActivity]
    active_days: int
    streak_days: int
    attempts_30d: int
    correct_30d: int
    avg_elapsed_ms: int | None
    weakest: list[ConceptStat]
    slowest: list[SlowConcept]
    mistakes_open: int
    mistakes_total: int


@dataclass(frozen=True)
class LearningStats:
    attempts: int
    correct: int
    concepts: int


@dataclass(frozen=True)
class ProfileItem:
    key: str
    label: str
    value: str | None
    updated_at: str | None


def normalize_concept(name: str) -> str:
    """同一个知识点的不同写法（全角、大小写、多余空白）归成同一个键。"""
    return " ".join(unicodedata.normalize("NFKC", name).split()).lower()


def _iso(moment: datetime) -> str:
    return moment.astimezone(UTC).isoformat(timespec="seconds")


def local_offset_minutes(now: datetime | None = None) -> int:
    """服务器本地时区相对 UTC 的偏移（分钟，东为正）。客户端没给 `tz` 时用它。"""
    offset = (now or datetime.now()).astimezone().utcoffset()
    return 0 if offset is None else round(offset.total_seconds() / 60)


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


def _mistake(row: tuple[Any, ...]) -> Mistake:
    options = json.loads(row[3])
    return Mistake(
        str(row[0]),
        str(row[1]),
        str(row[2]),
        options,
        _given(row[4]),
        _given(row[5]),
        str(row[6] or ""),
        str(row[7]),
        row[8],
    )


def _answer(row: tuple[Any, ...]) -> AnswerRecord:
    options = json.loads(row[6]) if row[6] is not None else None
    return AnswerRecord(
        row[0], row[1], bool(row[2]), row[3], row[4], row[5], options, row[7], row[8], row[9]
    )


def _rating(correct: bool, elapsed_ms: int | None) -> fsrs.Rating:
    if not correct:
        return fsrs.Rating.AGAIN
    return fsrs.Rating.HARD if elapsed_ms is not None and elapsed_ms > SLOW_MS else fsrs.Rating.GOOD


class LearningStore:
    def __init__(self, path: Path) -> None:
        self._db = Database(path, _SCHEMA, _migrate)

    # ---- 掌握度 ----

    def record_quiz(
        self,
        tool_call_id: str,
        concept: str,
        correct: bool,
        elapsed_ms: int | None = None,
        at: datetime | None = None,
        snapshot: QuizSnapshot | None = None,
        *,
        rating: fsrs.Rating | None = None,
        text_mistake: TextMistake | None = None,
    ) -> bool:
        """记一次作答并更新知识点；这个 `tool_call_id` 已经记过就什么都不改，返回 False。

        整段历史每轮都会重发，所以幂等靠主键冲突，不靠先查后写。跳过的题不要调用这里。
        `snapshot` 对错都存；答错时同一个事务里把题目也记进错题本。
        `rating` 给批改用：按得分率定档，客户端报的耗时反而是空的。
        `text_mistake` 是主观题的错题（没有选项，学生答案是文字），同样只在答错时给。
        """
        with contextlib.closing(self._db.connect()) as connection, connection:
            return self._record(
                connection,
                tool_call_id,
                concept,
                correct,
                elapsed_ms,
                at or datetime.now(UTC),
                snapshot,
                mistake=snapshot is not None and not correct,
                rating=rating,
                text_mistake=text_mistake,
            )

    @staticmethod
    def _record(
        connection: sqlite3.Connection,
        tool_call_id: str,
        concept: str,
        correct: bool,
        elapsed_ms: int | None,
        moment: datetime,
        snapshot: QuizSnapshot | None,
        *,
        mistake: bool = False,
        rating: fsrs.Rating | None = None,
        text_mistake: TextMistake | None = None,
    ) -> bool:
        display = " ".join(concept.split())
        name = normalize_concept(concept)
        if not name:
            raise ValueError("知识点名不能为空")
        if len(display) > MAX_CONCEPT_CHARS:
            raise ValueError(f"知识点名最多 {MAX_CONCEPT_CHARS} 个字")
        # 先写后读：INSERT 先拿到写锁，后面读到的概念行不会被别的线程改掉。
        inserted = connection.execute(
            "INSERT INTO quiz_results (tool_call_id, concept, correct, elapsed_ms, at,"
            f" {_QUIZ_SNAPSHOT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
            " ON CONFLICT (tool_call_id) DO NOTHING",
            (
                tool_call_id,
                name,
                correct,
                elapsed_ms,
                _iso(moment),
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
        if mistake and snapshot is not None:
            mistake_row: tuple[object, ...] = (
                snapshot.question,
                json.dumps(snapshot.options, ensure_ascii=False),
                snapshot.answer,
                snapshot.choice,
                snapshot.explanation,
            )
        # 主观题错题只在没做对时写：得分 0.5–0.8 算「勉强会」，不该出现在错题本里。
        elif text_mistake is not None and not correct:
            mistake_row = (
                text_mistake.question,
                "[]",
                json.dumps({"text": text_mistake.answer}, ensure_ascii=False),
                json.dumps({"text": text_mistake.choice}, ensure_ascii=False),
                text_mistake.explanation,
            )
        else:
            mistake_row = ()
        if mistake_row:
            connection.execute(
                f"INSERT INTO mistakes ({_MISTAKE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)",
                (tool_call_id, display, *mistake_row, _iso(moment)),
            )
            connection.execute(
                "DELETE FROM mistakes WHERE rowid NOT IN"
                " (SELECT rowid FROM mistakes ORDER BY rowid DESC LIMIT ?)",
                (MAX_MISTAKES,),
            )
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
                _iso(moment),
                _iso(due),
                memory.stability,
                memory.difficulty,
            ),
        )
        return True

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
            "due_at <= ?", "due_at, name", (_iso(now or datetime.now(UTC)), limit), now
        )

    def due_total(self, now: datetime | None = None) -> int:
        with contextlib.closing(self._db.connect()) as connection:
            (total,) = connection.execute(
                "SELECT COUNT(*) FROM concepts WHERE due_at <= ?", (_iso(now or datetime.now(UTC)),)
            ).fetchone()
        return total

    def weak(self, limit: int, now: datetime | None = None) -> list[Concept]:
        """作答不少而正确率低的，或者最近一次刚答错的；正确率低的在前。"""
        return self._concepts(
            "(attempts >= 2 AND correct * 1.0 / attempts < 0.6) OR streak = 0",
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

    # ---- 作答记录与学习分析 ----

    def answers(
        self,
        *,
        concept: str | None = None,
        correct: bool | None = None,
        limit: int = 50,
        before: datetime | None = None,
    ) -> tuple[list[AnswerRecord], int]:
        """按时间新的在前翻一页作答记录，返回 (这一页, 符合筛选的总数)。

        `total` 不算 `before`：它是一共做了多少道，翻页时不该越来越小。
        """
        filters: list[str] = []
        params: list[object] = []
        if concept is not None:
            filters.append("r.concept = ?")
            params.append(normalize_concept(concept))
        if correct is not None:
            filters.append("r.correct = ?")
            params.append(correct)
        where = f" WHERE {' AND '.join(filters)}" if filters else ""
        page_filters = [*filters]
        page_params = [*params]
        if before is not None:
            page_filters.append("r.at < ?")
            page_params.append(_iso(before))
        page_where = f" WHERE {' AND '.join(page_filters)}" if page_filters else ""
        with contextlib.closing(self._db.connect()) as connection:
            rows = connection.execute(
                f"SELECT {_ANSWER_COLUMNS} FROM quiz_results r"
                " LEFT JOIN concepts c ON c.name = r.concept"
                f"{page_where} ORDER BY r.at DESC, r.rowid DESC LIMIT ?",
                (*page_params, limit),
            ).fetchall()
            (total,) = connection.execute(
                f"SELECT COUNT(*) FROM quiz_results r{where}", tuple(params)
            ).fetchone()
        return [_answer(row) for row in rows], total

    def insights(self, tz_minutes: int = 0, now: datetime | None = None) -> Insights:
        """最近 `INSIGHT_DAYS` 天的做题情况，按学生时区的日期分天。

        `tz_minutes` 是相对 UTC 的偏移（东为正）：`at` 存的是 UTC，跨天只有按学生那边的日期算才对。
        薄弱和慢的统计用全部历史，不只是这 30 天。
        """
        moment = (now or datetime.now(UTC)).astimezone(UTC)
        today = (moment + timedelta(minutes=tz_minutes)).date()
        first = today - timedelta(days=INSIGHT_DAYS - 1)
        shift = f"{tz_minutes:+d} minutes"
        with contextlib.closing(self._db.connect()) as connection:
            daily = {
                day: (attempts, correct)
                for day, attempts, correct in connection.execute(
                    "SELECT date(at, ?) AS day, COUNT(*), SUM(correct) FROM quiz_results"
                    " WHERE date(at, ?) >= ? GROUP BY day",
                    (shift, shift, first.isoformat()),
                )
            }
            (avg_elapsed,) = connection.execute(
                "SELECT AVG(elapsed_ms) FROM quiz_results"
                " WHERE elapsed_ms IS NOT NULL AND date(at, ?) >= ?",
                (shift, first.isoformat()),
            ).fetchone()
            weakest = connection.execute(
                "SELECT COALESCE(c.display, r.concept), COUNT(*), SUM(r.correct)"
                " FROM quiz_results r LEFT JOIN concepts c ON c.name = r.concept"
                " GROUP BY r.concept HAVING COUNT(*) >= ?"
                " ORDER BY SUM(r.correct) * 1.0 / COUNT(*), COUNT(*) DESC, r.concept LIMIT ?",
                (INSIGHT_MIN_ATTEMPTS, WEAKEST_LIMIT),
            ).fetchall()
            slowest = connection.execute(
                "SELECT COALESCE(c.display, r.concept), COUNT(*), AVG(r.elapsed_ms)"
                " FROM quiz_results r LEFT JOIN concepts c ON c.name = r.concept"
                " WHERE r.elapsed_ms IS NOT NULL GROUP BY r.concept HAVING COUNT(*) >= ?"
                " ORDER BY AVG(r.elapsed_ms) DESC, r.concept LIMIT ?",
                (INSIGHT_MIN_ATTEMPTS, SLOWEST_LIMIT),
            ).fetchall()
            (mistakes_total,) = connection.execute("SELECT COUNT(*) FROM mistakes").fetchone()
            (mistakes_open,) = connection.execute(
                "SELECT COUNT(*) FROM mistakes WHERE resolved_at IS NULL"
            ).fetchone()

        days = [
            DayActivity(day.isoformat(), *daily.get(day.isoformat(), (0, 0)))
            for day in (first + timedelta(days=index) for index in range(INSIGHT_DAYS))
        ]
        # 今天还没做题时，连续天数从昨天往前数，不该因为今天还没开始就归零。
        counted = [day.attempts for day in days]
        if counted and counted[-1] == 0:
            counted.pop()
        streak = 0
        for attempts in reversed(counted):
            if attempts == 0:
                break
            streak += 1
        return Insights(
            days=days,
            active_days=sum(1 for day in days if day.attempts),
            streak_days=streak,
            attempts_30d=sum(day.attempts for day in days),
            correct_30d=sum(day.correct for day in days),
            avg_elapsed_ms=None if avg_elapsed is None else round(avg_elapsed),
            weakest=[ConceptStat(*row) for row in weakest],
            slowest=[
                SlowConcept(concept, attempts, round(average))
                for concept, attempts, average in slowest
            ],
            mistakes_open=mistakes_open,
            mistakes_total=mistakes_total,
        )

    def delete_concept(self, name: str) -> bool:
        with contextlib.closing(self._db.connect()) as connection, connection:
            return (
                connection.execute(
                    "DELETE FROM concepts WHERE name = ?", (normalize_concept(name),)
                ).rowcount
                > 0
            )

    # ---- 错题本 ----

    def mistakes(self, limit: int) -> list[Mistake]:
        """没攻克的在前，各自按时间新的在前。"""
        with contextlib.closing(self._db.connect()) as connection:
            rows = connection.execute(
                f"SELECT {_MISTAKE_COLUMNS} FROM mistakes"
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

    def answer_mistake(
        self,
        mistake_id: str,
        choice: int,
        elapsed_ms: int | None = None,
        at: datetime | None = None,
    ) -> bool | None:
        """重做一道错题，返回是否答对；没有这道题返回 None，选项下标越界抛 `ValueError`。

        答对就算攻克；不论对错都按一次新的作答记进知识点。
        """
        moment = at or datetime.now(UTC)
        with contextlib.closing(self._db.connect()) as connection, connection:
            row = connection.execute(
                "SELECT concept, question, options, answer, explanation FROM mistakes"
                " WHERE tool_call_id = ?",
                (mistake_id,),
            ).fetchone()
            if row is None:
                return None
            concept, question, options, answer, explanation = row
            option_list: list[str] = json.loads(options)
            if not 0 <= choice < len(option_list):
                raise ValueError("选项不存在")
            correct = choice == answer
            if correct:
                connection.execute(
                    "UPDATE mistakes SET resolved_at = COALESCE(resolved_at, ?)"
                    " WHERE tool_call_id = ?",
                    (_iso(moment), mistake_id),
                )
            self._record(
                connection,
                f"redo-{uuid.uuid4().hex}",
                concept,
                correct,
                elapsed_ms,
                moment,
                QuizSnapshot(question, option_list, answer, choice, explanation),
            )
        return correct

    def delete_mistake(self, mistake_id: str) -> bool:
        with contextlib.closing(self._db.connect()) as connection, connection:
            return (
                connection.execute(
                    "DELETE FROM mistakes WHERE tool_call_id = ?", (mistake_id,)
                ).rowcount
                > 0
            )

    # ---- 画像 ----

    def profile(self) -> list[ProfileItem]:
        """按 `PROFILE_KEYS` 的顺序返回全部键，没填的值是 None。"""
        with contextlib.closing(self._db.connect()) as connection:
            rows = connection.execute("SELECT key, value, updated_at FROM profile").fetchall()
        known = {key: (value, updated_at) for key, value, updated_at in rows}
        return [
            ProfileItem(key, label, *known.get(key, (None, None)))
            for key, label in PROFILE_KEYS.items()
        ]

    def set_profile(self, key: str, value: str) -> ProfileItem:
        """写入一项画像；去掉空白后是空的就清除这一项。"""
        if key not in PROFILE_KEYS:
            raise ValueError(f"没有这一项画像：{key}")
        text = " ".join(value.split())
        if len(text) > MAX_PROFILE_CHARS:
            raise ValueError(f"画像的一项最多 {MAX_PROFILE_CHARS} 个字")
        if not text:
            self.clear_profile(key)
            return ProfileItem(key, PROFILE_KEYS[key], None, None)
        updated_at = _iso(datetime.now(UTC))
        with contextlib.closing(self._db.connect()) as connection, connection:
            connection.execute(
                "INSERT INTO profile (key, value, updated_at) VALUES (?, ?, ?)"
                " ON CONFLICT (key) DO UPDATE SET value = excluded.value,"
                " updated_at = excluded.updated_at",
                (key, text, updated_at),
            )
        return ProfileItem(key, PROFILE_KEYS[key], text, updated_at)

    def clear_profile(self, key: str) -> None:
        if key not in PROFILE_KEYS:
            raise ValueError(f"没有这一项画像：{key}")
        with contextlib.closing(self._db.connect()) as connection, connection:
            connection.execute("DELETE FROM profile WHERE key = ?", (key,))

    def unknown_profile_keys(self, limit: int) -> list[str]:
        return [item.key for item in self.profile() if item.value is None][:limit]

    def days_left(self, now: datetime | None = None) -> int | None:
        """离考试还有几天（已过为负数）；没填或解析不了返回 None。"""
        exam = next(item.value for item in self.profile() if item.key == "exam_date")
        parsed = parse_date(exam) if exam else None
        return None if parsed is None else (parsed - (now or datetime.now()).date()).days


_DATE = re.compile(r"(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})")


def parse_date(text: str) -> date | None:
    """认 2026-12-26、2026/12/26、2026.12.26、2026年12月26日 这类写法，后面跟别的字也行。"""
    found = _DATE.search(unicodedata.normalize("NFKC", text))
    if found is None:
        return None
    try:
        return date(*map(int, found.groups()))
    except ValueError:  # 2026-02-30 这类不存在的日子
        return None


# 注入提示词的额度：和记忆一样，别挤掉题目本身。各项的字数和条数都有上限，
# 最坏情况（7 项画像写满、5 个薄弱点、5 个到期点，名字都满 30 字）也不到 1200 字。
MAX_PROMPT_VALUE_CHARS = 80
MAX_PROMPT_UNKNOWN = 3
MAX_PROMPT_CONCEPTS = 5

LEARNING_HEADING = "你记录的这个学生的学习情况："


def _clip(text: str) -> str:
    return text if len(text) <= MAX_PROMPT_VALUE_CHARS else text[:MAX_PROMPT_VALUE_CHARS] + "…"


def build_learning_instructions(store: LearningStore, now: datetime | None = None) -> str:
    """把画像、薄弱知识点、到期待复习拼成一小段提示。

    画像有已知项就列出来，有没填的就列出前几项，所以这一段总是有内容（新装机时就是"还不了解"）。
    读库失败会抛异常，调用方要当作"这次没有学习信息"处理。
    """
    items = store.profile()
    days = store.days_left(now)
    known: list[str] = []
    for item in items:
        if item.value is not None:
            counting = item.key == "exam_date" and days is not None and days >= 0
            countdown = f"（还有 {days} 天）" if counting else ""
            known.append(f"- {item.label}：{_clip(item.value)}{countdown}")
    sections: list[str] = []
    if known:
        sections.append("\n".join(["已知画像：", *known]))
    unknown = [item.label for item in items if item.value is None][:MAX_PROMPT_UNKNOWN]
    if unknown:
        sections.append(
            f"还不了解：{'、'.join(unknown)}。知道这些能把讲解调得更合适；先答完眼前的问题，"
            "遇到自然的机会再随口问一句，不要连着追问。"
        )
    weak = store.weak(MAX_PROMPT_CONCEPTS)
    if weak:
        listed = "、".join(f"{c.display}（答对 {c.correct}/作答 {c.attempts}）" for c in weak)
        sections.append(f"薄弱知识点：{listed}")
    weak_names = {c.name for c in weak}
    due = [c for c in store.due(2 * MAX_PROMPT_CONCEPTS, now) if c.name not in weak_names]
    if due:
        sections.append("到期待复习：" + "、".join(c.display for c in due[:MAX_PROMPT_CONCEPTS]))

    return "\n".join([LEARNING_HEADING, *sections])
