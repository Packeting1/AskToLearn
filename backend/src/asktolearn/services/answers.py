"""作答记录与学习分析：翻页看做过哪些题，以及最近 30 天的做题情况。

作答记录存在 `quiz_results`（表归 `services/concepts.py` 管），这里只读：翻页时按
`at` + `rowid` 稳定排序，`total` 不受 `before` 影响。学习分析按学生时区的日期分天，
薄弱和慢的统计用全部历史，不只是这 30 天；错题数从错题本那边取。
"""

import contextlib
import json
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from asktolearn.services.concepts import normalize_concept
from asktolearn.services.database import Database
from asktolearn.services.learning_time import iso
from asktolearn.services.mistakes import MistakeStore

# 学习分析的时间窗口和门槛。
INSIGHT_DAYS = 30
INSIGHT_MIN_ATTEMPTS = 2
WEAKEST_LIMIT = 5
SLOWEST_LIMIT = 3

# 按列名读，不靠位置：这两段查询左边是子查询、右边是联表，列序改一次就会读错位。
ANSWER_COLUMNS = (
    "r.tool_call_id AS tool_call_id, COALESCE(c.display, r.concept) AS concept,"
    " r.correct AS correct, r.elapsed_ms AS elapsed_ms, r.at AS at, r.question AS question,"
    " r.options AS options, r.answer AS answer, r.choice AS choice,"
    " r.explanation AS explanation"
)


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


def _answer(row: sqlite3.Row) -> AnswerRecord:
    return AnswerRecord(
        id=str(row["tool_call_id"]),
        concept=str(row["concept"]),
        correct=bool(row["correct"]),
        elapsed_ms=row["elapsed_ms"],
        at=str(row["at"]),
        question=row["question"],
        options=json.loads(row["options"]) if row["options"] is not None else None,
        answer=row["answer"],
        choice=row["choice"],
        explanation=row["explanation"],
    )


class AnswerStore:
    def __init__(self, db: Database, mistakes: MistakeStore) -> None:
        self._db = db
        self._mistakes = mistakes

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
            page_params.append(iso(before))
        page_where = f" WHERE {' AND '.join(page_filters)}" if page_filters else ""
        with contextlib.closing(self._db.connect()) as connection:
            connection.row_factory = sqlite3.Row
            rows = connection.execute(
                f"SELECT {ANSWER_COLUMNS} FROM quiz_results r"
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
            connection.row_factory = sqlite3.Row
            daily = {
                row["day"]: (row["attempts"], row["correct"])
                for row in connection.execute(
                    "SELECT date(at, ?) AS day, COUNT(*) AS attempts, SUM(correct) AS correct"
                    " FROM quiz_results WHERE date(at, ?) >= ? GROUP BY day",
                    (shift, shift, first.isoformat()),
                )
            }
            (avg_elapsed,) = connection.execute(
                "SELECT AVG(elapsed_ms) FROM quiz_results"
                " WHERE elapsed_ms IS NOT NULL AND date(at, ?) >= ?",
                (shift, first.isoformat()),
            ).fetchone()
            weakest = connection.execute(
                "SELECT COALESCE(c.display, r.concept) AS concept, COUNT(*) AS attempts,"
                " SUM(r.correct) AS correct"
                " FROM quiz_results r LEFT JOIN concepts c ON c.name = r.concept"
                " GROUP BY r.concept HAVING COUNT(*) >= ?"
                " ORDER BY SUM(r.correct) * 1.0 / COUNT(*), COUNT(*) DESC, r.concept LIMIT ?",
                (INSIGHT_MIN_ATTEMPTS, WEAKEST_LIMIT),
            ).fetchall()
            slowest = connection.execute(
                "SELECT COALESCE(c.display, r.concept) AS concept, COUNT(*) AS attempts,"
                " AVG(r.elapsed_ms) AS average"
                " FROM quiz_results r LEFT JOIN concepts c ON c.name = r.concept"
                " WHERE r.elapsed_ms IS NOT NULL GROUP BY r.concept HAVING COUNT(*) >= ?"
                " ORDER BY AVG(r.elapsed_ms) DESC, r.concept LIMIT ?",
                (INSIGHT_MIN_ATTEMPTS, SLOWEST_LIMIT),
            ).fetchall()
            mistakes_total, mistakes_open = self._mistakes.counts(connection)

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
            weakest=[
                ConceptStat(row["concept"], row["attempts"], row["correct"]) for row in weakest
            ],
            slowest=[
                SlowConcept(row["concept"], row["attempts"], round(row["average"]))
                for row in slowest
            ],
            mistakes_open=mistakes_open,
            mistakes_total=mistakes_total,
        )
