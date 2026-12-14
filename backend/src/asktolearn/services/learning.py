"""学习存储：知识点掌握度（FSRS 间隔复习）、错题本、作答记录和学生画像。

和长期记忆共用开关与 SQLite 文件（`memory_enabled` / `memory_path`），表不同。
连接的打开方式见 `services/database.py`。

各张表按职责拆在几个模块里：`concepts.py`（知识点与作答记录、FSRS 更新）、`mistakes.py`
（错题本）、`answers.py`（作答记录与学习分析）、`profile_store.py`（画像与倒计时）。
`LearningStore` 是门面：外面只认这一个对象，读操作直接转发，跨表的写入（记一次作答、
重做一道错题）要在同一个事务里，所以留在这里按顺序调用各 store 的连接级方法。

读写失败（磁盘满、文件被占用）直接抛 `sqlite3.Error` / `OSError`：这里不吞，
由调用方决定降级方式（注入提示词时丢掉，写入时告诉模型"这次没记上"）。
"""

import contextlib
import hashlib
import json
import sqlite3
import uuid
from collections.abc import Generator
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING

from asktolearn.services import concepts, fsrs, mistakes, profile_store
from asktolearn.services.answers import (
    INSIGHT_DAYS,
    INSIGHT_MIN_ATTEMPTS,
    SLOWEST_LIMIT,
    WEAKEST_LIMIT,
    AnswerRecord,
    AnswerStore,
    ConceptStat,
    DayActivity,
    Insights,
    SlowConcept,
)
from asktolearn.services.concepts import (
    MAX_CONCEPT_CHARS,
    MAX_QUIZ_RESULTS,
    SLOW_MS,
    AddedConcept,
    Concept,
    ConceptStore,
    LearningStats,
    QuizSnapshot,
    TextMistake,
    concept_names,
    normalize_concept,
)
from asktolearn.services.database import Database
from asktolearn.services.learning_time import local_offset_minutes
from asktolearn.services.mistakes import MAX_MISTAKES, Mistake, MistakeStore
from asktolearn.services.profile_store import (
    MAX_PROFILE_CHARS,
    PROFILE_KEYS,
    ProfileItem,
    ProfileStore,
    parse_date,
)

if TYPE_CHECKING:
    from asktolearn.services.drills import Drill

__all__ = [
    "INSIGHT_DAYS",
    "INSIGHT_MIN_ATTEMPTS",
    "LEARNING_HEADING",
    "MAX_CONCEPT_CHARS",
    "MAX_MISTAKES",
    "MAX_PROFILE_CHARS",
    "MAX_PROMPT_CONCEPTS",
    "MAX_PROMPT_UNKNOWN",
    "MAX_PROMPT_VALUE_CHARS",
    "MAX_QUIZ_RESULTS",
    "PROFILE_KEYS",
    "SLOWEST_LIMIT",
    "SLOW_MS",
    "WEAKEST_LIMIT",
    "AddedConcept",
    "AnswerRecord",
    "Concept",
    "ConceptStat",
    "DayActivity",
    "Insights",
    "LearningStats",
    "LearningStore",
    "Mistake",
    "ProfileItem",
    "QuizSnapshot",
    "SlowConcept",
    "TextMistake",
    "build_learning_instructions",
    "local_offset_minutes",
    "normalize_concept",
    "parse_date",
]

# 一张表一个模块管，但库和连接只有一个：建表和迁移照旧在第一次连接时一次做完。
_SCHEMA = (
    concepts.SCHEMA
    + mistakes.SCHEMA
    + profile_store.SCHEMA
    + """
CREATE TABLE IF NOT EXISTS cleared_answers (digest BLOB PRIMARY KEY);
CREATE TABLE IF NOT EXISTS bank_snapshots (
    id TEXT PRIMARY KEY, question_id TEXT, stem TEXT, options TEXT, chosen TEXT, solution TEXT
);
CREATE TRIGGER IF NOT EXISTS forget_bank_snapshot AFTER DELETE ON quiz_results BEGIN
    DELETE FROM bank_snapshots WHERE id = OLD.tool_call_id;
END;
CREATE TABLE IF NOT EXISTS drills (
    id TEXT PRIMARY KEY, version INTEGER NOT NULL, state TEXT NOT NULL
);
"""
)


class LearningStore:
    def __init__(self, path: Path) -> None:
        self._db = Database(path, _SCHEMA, concepts.migrate)
        self._concepts = ConceptStore(self._db)
        self._mistakes = MistakeStore(self._db)
        self._answers = AnswerStore(self._db, self._mistakes)
        self._profile = ProfileStore(self._db)

    @contextlib.contextmanager
    def _transaction(self) -> Generator[sqlite3.Connection]:
        """一个事务里可以同时写知识点、作答记录和错题本；出错整段回滚。"""
        with contextlib.closing(self._db.connect()) as connection, connection:
            yield connection

    def clear_categories(self, categories: set[str]) -> None:
        """同一事务内清除明确选中的学习数据。保留画像、收藏和记忆。"""
        with self._transaction() as connection:
            connection.execute("BEGIN IMMEDIATE")
            tables = {
                r[0]
                for r in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")
            }
            if "learning" in categories:
                # 旧对话会重发作答，只留编号摘要防止恢复已删除的记录。
                connection.executemany(
                    "INSERT OR IGNORE INTO cleared_answers VALUES (?)",
                    (
                        (hashlib.sha256(row[0].encode()).digest(),)
                        for row in connection.execute("SELECT tool_call_id FROM quiz_results")
                    ),
                )
                if "learning_memory" in tables:
                    connection.execute("UPDATE learning_memory SET evidence='[]'")
                connection.execute("DELETE FROM quiz_results")
                connection.execute("DELETE FROM concepts")
                connection.execute("DELETE FROM drills")
            if "mistakes" in categories:
                connection.execute("DELETE FROM mistakes")
            if "plan" in categories and "plan_items" in tables:
                connection.execute("DELETE FROM plan_items")

    def bank_snapshots(
        self, ids: list[str]
    ) -> list[tuple[str, str, str, list[str], list[int], list[int]]]:
        with self._transaction() as connection:
            rows = connection.execute(
                "SELECT * FROM bank_snapshots WHERE id IN (SELECT value FROM json_each(?))",
                (json.dumps(ids),),
            )
            return [
                (key, qid, stem, json.loads(opts), json.loads(given), json.loads(answer))
                for key, qid, stem, opts, given, answer in rows
            ]

    def selected_drills(self, ids: list[str]) -> list[str]:
        with self._transaction() as connection:
            rows = connection.execute(
                "SELECT state FROM drills WHERE id IN (SELECT value FROM json_each(?))",
                (json.dumps(ids),),
            )
            return [row[0] for row in rows]

    def drill_focus(self) -> tuple[str | None, list[str]]:
        with self._transaction() as connection:
            pending = connection.execute(
                "SELECT state FROM drills WHERE version < 4"
                " AND json_extract(state, '$.next_step') = ''"
                " ORDER BY rowid DESC LIMIT 1"
            ).fetchone()
            completed = connection.execute(
                "SELECT state FROM drills WHERE json_extract(state, '$.demo') = 0"
                " AND json_extract(state, '$.next_step') != '' ORDER BY rowid DESC LIMIT 20"
            )
            return pending[0] if pending else None, [row[0] for row in completed]

    def drill_states(
        self, drill_id: str | None = None, *, offset: int = 0, first: str | None = None
    ) -> list[str]:
        with self._transaction() as connection:
            if drill_id:
                rows = connection.execute("SELECT state FROM drills WHERE id=?", (drill_id,))
            elif first:
                rows = connection.execute(
                    "SELECT state FROM drills ORDER BY (id=?) DESC, rowid DESC LIMIT 21 OFFSET ?",
                    (first, offset),
                )
            else:
                rows = connection.execute(
                    "SELECT state FROM drills ORDER BY rowid DESC LIMIT 21 OFFSET ?", (offset,)
                )
            return [row[0] for row in rows]

    def delete_drill(self, drill_id: str) -> None:
        with self._transaction() as connection:
            connection.execute("DELETE FROM drills WHERE id=?", (drill_id,))

    def save_drill(self, drill: "Drill") -> bool:
        # 同一题在两台设备上提交时，只有先得到写锁的版本可以同时更新进度、FSRS 和错题。
        with self._transaction() as connection:
            state = drill.model_dump_json()
            if not drill.version:
                connection.execute("INSERT INTO drills VALUES (?, 0, ?)", (drill.id, state))
                return True
            if not connection.execute(
                "UPDATE drills SET state=?, version=? WHERE id=? AND version=?",
                (state, drill.version, drill.id, drill.version - 1),
            ).rowcount:
                return False
            current = drill.rounds[-1]
            attempt = current.attempt
            if drill.demo or not attempt or current.feedback:
                return True
            quiz = current.exercise
            snapshot = QuizSnapshot(
                quiz.question, quiz.options, quiz.answer, attempt.choice, quiz.explanation
            )
            correct = attempt.choice == quiz.answer
            key = f"drill-{drill.id}-{len(drill.rounds)}"
            self._record_quiz(
                connection,
                key,
                drill.topic,
                correct,
                attempt.elapsed_ms,
                datetime.now(UTC),
                snapshot,
                fsrs.Rating.HARD if correct and attempt.supported else None,
                None,
            )
            return True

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
        bank_snapshot: tuple[str, str, tuple[str, ...], list[int], tuple[int, ...]] | None = None,
    ) -> bool:
        """记一次作答并更新知识点；这个 `tool_call_id` 已经记过就什么都不改，返回 False。

        整段历史每轮都会重发，所以幂等靠主键冲突，不靠先查后写。跳过的题不要调用这里。
        `snapshot` 对错都存；答错时同一个事务里把题目也记进错题本。
        `rating` 给批改用：按得分率定档，客户端报的耗时反而是空的。
        `text_mistake` 是主观题的错题（没有选项，学生答案是文字），同样只在答错时给。
        """
        with self._transaction() as connection:
            digest = hashlib.sha256(tool_call_id.encode()).digest()
            connection.execute("BEGIN IMMEDIATE")
            if connection.execute(
                "SELECT 1 FROM cleared_answers WHERE digest=?", (digest,)
            ).fetchone():
                return False
            added = self._record_quiz(
                connection,
                tool_call_id,
                concept,
                correct,
                elapsed_ms,
                at or datetime.now(UTC),
                snapshot,
                rating,
                text_mistake,
            )
            if added and bank_snapshot:
                qid, stem, options, choice, key = bank_snapshot
                connection.execute(
                    "INSERT INTO bank_snapshots VALUES(?,?,?,?,?,?)",
                    (
                        tool_call_id,
                        qid,
                        stem,
                        json.dumps(options),
                        json.dumps(choice),
                        json.dumps(key),
                    ),
                )
            return added

    def _record_quiz(
        self,
        connection: sqlite3.Connection,
        tool_call_id: str,
        concept: str,
        correct: bool,
        elapsed_ms: int | None,
        moment: datetime,
        snapshot: QuizSnapshot | None,
        rating: fsrs.Rating | None,
        text_mistake: TextMistake | None,
    ) -> bool:
        name, display = concept_names(concept)
        if not self._concepts.insert_result(
            connection, tool_call_id, name, correct, elapsed_ms, moment, snapshot
        ):
            return False
        # 主观题得分 0.5–0.8 算「勉强会」，不该出现在错题本里。
        if not correct and (snapshot is not None or text_mistake is not None):
            self._mistakes.add(
                connection,
                tool_call_id,
                display,
                snapshot=snapshot,
                text_mistake=text_mistake,
                at=moment,
            )
        self._concepts.apply_review(connection, name, display, correct, elapsed_ms, moment, rating)
        return True

    def due(self, limit: int, now: datetime | None = None) -> list[Concept]:
        return self._concepts.due(limit, now)

    def due_total(self, now: datetime | None = None) -> int:
        return self._concepts.due_total(now)

    def weak(self, limit: int, now: datetime | None = None) -> list[Concept]:
        return self._concepts.weak(limit, now)

    def recent(self, limit: int, now: datetime | None = None) -> list[Concept]:
        return self._concepts.recent(limit, now)

    def stats(self) -> LearningStats:
        return self._concepts.stats()

    def add_for_review(self, concept: str, now: datetime | None = None) -> AddedConcept:
        return self._concepts.add_for_review(concept, now)

    def delete_concept(self, name: str) -> bool:
        return self._concepts.delete_concept(name)

    # ---- 作答记录与学习分析 ----

    def answers(
        self,
        *,
        concept: str | None = None,
        correct: bool | None = None,
        limit: int = 50,
        before: datetime | None = None,
    ) -> tuple[list[AnswerRecord], int]:
        """按时间新的在前翻一页作答记录，返回 (这一页, 符合筛选的总数)。"""
        return self._answers.answers(concept=concept, correct=correct, limit=limit, before=before)

    def insights(self, tz_minutes: int = 0, now: datetime | None = None) -> Insights:
        """最近 `INSIGHT_DAYS` 天的做题情况，按学生时区的日期分天。"""
        return self._answers.insights(tz_minutes, now)

    # ---- 错题本 ----

    def mistakes(self, limit: int) -> list[Mistake]:
        """没攻克的在前，各自按时间新的在前。"""
        return self._mistakes.mistakes(limit)

    def open_mistakes(self) -> int:
        return self._mistakes.open_mistakes()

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
        with self._transaction() as connection:
            row = self._mistakes.get(connection, mistake_id)
            if row is None:
                return None
            options: list[str] = json.loads(row["options"])
            if not 0 <= choice < len(options):
                raise ValueError("选项不存在")
            name, display = concept_names(str(row["concept"]))
            correct = choice == row["answer"]
            if correct:
                self._mistakes.resolve(connection, mistake_id, moment)
            self._concepts.insert_result(
                connection,
                f"redo-{uuid.uuid4().hex}",
                name,
                correct,
                elapsed_ms,
                moment,
                QuizSnapshot(
                    str(row["question"]),
                    options,
                    row["answer"],
                    choice,
                    str(row["explanation"]),
                ),
            )
            self._concepts.apply_review(
                connection, name, display, correct, elapsed_ms, moment, None
            )
        return correct

    def delete_mistake(self, mistake_id: str) -> bool:
        return self._mistakes.delete(mistake_id)

    # ---- 画像 ----

    def profile(self) -> list[ProfileItem]:
        """按 `PROFILE_KEYS` 的顺序返回全部键，没填的值是 None。"""
        return self._profile.profile()

    def set_profile(self, key: str, value: str) -> ProfileItem:
        """写入一项画像；去掉空白后是空的就清除这一项。"""
        return self._profile.set_profile(key, value)

    def clear_profile(self, key: str) -> None:
        self._profile.clear_profile(key)

    def unknown_profile_keys(self, limit: int) -> list[str]:
        return self._profile.unknown_profile_keys(limit)

    def days_left(self, now: datetime | None = None) -> int | None:
        """离考试还有几天（已过为负数）；没填或解析不了返回 None。"""
        return self._profile.days_left(now)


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
