"""模拟考试的存储：卷子、卷面题号分值和作答。

考试和题库共用同一个 SQLite 文件（表在 `schema.py` 里一起建），但题池要「一次拿一科
所有题」、做题要按考试 id 成批取，`BankStore` 的读接口是按试卷和条件取的，所以这里
直接查 `questions`，不去改题库的查询。
"""

import contextlib
import json
import sqlite3
import uuid
from collections import Counter
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from asktolearn.bank.exams import UNKNOWN_TOPIC, ExamItem, PoolQuestion
from asktolearn.bank.models import PublicQuestion, as_int, as_list, as_object, as_str
from asktolearn.bank.schema import SCHEMA
from asktolearn.bank.store import BankMissing, BankStore, migrate_chapter
from asktolearn.bank.topics import attach as attach_topic_functions
from asktolearn.services.database import Database
from asktolearn.services.user_context import current_user_key


@dataclass(frozen=True)
class ExamRow:
    id: str
    title: str
    subject: str
    kind: str
    paper_ids: tuple[str, ...]
    blueprint: dict[str, Any]
    duration_min: int
    total_score: float
    status: str
    started_at: str
    submitted_at: str | None
    graded_at: str | None
    score: float | None
    created_at: str
    questions: int
    # 交卷后模型写的行为观察 {text, generated_at}；还没生成时是 None。
    observation: dict[str, Any] | None = None
    # 草稿画板的截图（相对素材目录）；没开过画板时是 None。
    board_image: str | None = None


@dataclass(frozen=True)
class ExamQuestion:
    """卷面上的一道题：带考试里的题号和分值，没有答案。"""

    id: str
    number: int
    score: float
    paper_id: str
    section_id: str
    subject: str
    year: int
    kind: str
    stem: str
    options: tuple[str, ...]
    images: tuple[str, ...]
    tags: tuple[str, ...]
    topic: str
    chapter: str | None
    verify: str
    retired: bool


@dataclass(frozen=True)
class ExamAnswer:
    question_id: str
    # 选择题的下标：单选原样存 int，多选存数组，判分时统一成集合比较。
    choice: int | list[int] | None
    text: str | None
    image_path: str | None
    elapsed_ms: int | None
    correct: bool | None
    score: float | None
    # 作答过程的行为记录；老作答没有这一项。
    observation: dict[str, Any] | None = None


@dataclass(frozen=True)
class QuestionKey:
    """交卷之后才允许看的东西：答案、解析、参考答案。"""

    answer: dict[str, Any]
    explanation: str | None
    solution: str | None


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _json(value: object) -> object:
    if not isinstance(value, str):
        return None
    try:
        return json.loads(value)
    except ValueError:
        return None


def _texts(value: object) -> tuple[str, ...]:
    return tuple(name for name in map(as_str, as_list(_json(value))) if name)


def _choice(value: object) -> int | list[int] | None:
    raw = _json(value)
    if isinstance(raw, int) and not isinstance(raw, bool):
        return raw
    indices = [index for index in map(as_int, as_list(raw)) if index is not None]
    return indices or None


_POOL_SQL = """
SELECT q.id, q.paper_id, q.section_id, p.year, q.number, q.kind, q.score,
       topic_display(p.subject, q.topic),
       (s.material IS NOT NULL AND TRIM(s.material) <> '') AS has_material,
       (json_type(q.answer, '$.choices') IS NOT NULL
        OR json_type(q.answer, '$.text') IS NOT NULL) AS has_answer
FROM questions q
JOIN papers p ON p.id = q.paper_id
LEFT JOIN sections s ON s.id = q.section_id
WHERE q.retired = 0
"""

_EXAM_COLUMNS = (
    "e.id, e.title, e.subject, e.kind, e.paper_ids, e.blueprint, e.duration_min,"
    " e.total_score, e.status, e.started_at, e.submitted_at, e.graded_at, e.score,"
    " e.created_at, (SELECT COUNT(*) FROM exam_questions q WHERE q.exam_id = e.id),"
    " e.observation, e.board_image"
)

_QUESTION_SQL = """
SELECT eq.question_id, eq.number, eq.score, q.paper_id, q.section_id, p.subject, p.year,
       q.kind, q.stem, q.options, q.images, q.tags, topic_display(p.subject, q.topic),
       q.chapter, q.verify, q.retired
FROM exam_questions eq
JOIN questions q ON q.id = eq.question_id
JOIN papers p ON p.id = q.paper_id
JOIN exams e ON e.id = eq.exam_id AND e.owner = ?
WHERE eq.exam_id = ?
ORDER BY eq.number
"""


class ExamStore:
    def __init__(self, bank: BankStore) -> None:
        self.bank = bank
        self.path = bank.path
        self.assets = bank.assets
        self._db = Database(bank.path, SCHEMA, migrate_chapter)

    def owner(self) -> str:
        return current_user_key()

    def _owned(self, exam_id: str) -> bool:
        return self.get(exam_id) is not None

    def _connect(self) -> sqlite3.Connection:
        if not self.path.exists():
            raise BankMissing("还没有导入题库：先在后端运行导入命令（见 AGENTS.md）")
        return attach_topic_functions(self._db.connect())

    # ---- 题池 ----

    def pool(
        self, *, subject: str | None = None, paper_id: str | None = None
    ) -> list[PoolQuestion]:
        where: list[str] = []
        params: list[Any] = []
        if subject is not None:
            where.append("p.subject = ?")
            params.append(subject)
        if paper_id is not None:
            where.append("q.paper_id = ?")
            params.append(paper_id)
        sql = _POOL_SQL
        if where:
            sql += " AND " + " AND ".join(where)
        sql += " ORDER BY p.year, q.number, q.id"
        with contextlib.closing(self._connect()) as connection:
            rows = connection.execute(sql, params).fetchall()
        return [
            PoolQuestion(
                id=str(row[0]),
                paper_id=str(row[1]),
                section_id=str(row[2]),
                year=int(row[3]),
                number=int(row[4]),
                kind=str(row[5]),
                score=row[6],
                topic=str(row[7]) or UNKNOWN_TOPIC,
                has_material=bool(row[8]),
                has_answer=bool(row[9]),
            )
            for row in rows
        ]

    def topic_share(self, subject: str, *, since: int) -> Counter[str]:
        """近十年真题里每个考点出了多少题，成绩页拿它和本次考试对照。"""
        with contextlib.closing(self._connect()) as connection:
            rows = connection.execute(
                "SELECT topic_display(p.subject, q.topic) AS shown, COUNT(*) FROM questions q"
                " JOIN papers p ON p.id = q.paper_id"
                " WHERE p.subject = ? AND p.year >= ? AND q.retired = 0 GROUP BY shown",
                (subject, since),
            ).fetchall()
        return Counter({str(row[0]) or UNKNOWN_TOPIC: int(row[1]) for row in rows})

    # ---- 卷子 ----

    def create(
        self,
        *,
        title: str,
        subject: str,
        kind: str,
        blueprint: dict[str, Any],
        duration_min: int,
        total_score: float,
        items: tuple[ExamItem, ...],
    ) -> ExamRow:
        exam_id = uuid.uuid4().hex
        now = _now()
        with contextlib.closing(self._connect()) as connection, connection:
            connection.execute(
                "INSERT INTO exams (id, owner, title, subject, kind, paper_ids, blueprint,"
                " duration_min, total_score, status, started_at, submitted_at, graded_at, score,"
                " created_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'in_progress', ?, NULL, NULL, NULL, ?)",
                (
                    exam_id,
                    self.owner(),
                    title,
                    subject,
                    kind,
                    json.dumps(sorted({item.paper_id for item in items}), ensure_ascii=False),
                    json.dumps(blueprint, ensure_ascii=False),
                    duration_min,
                    total_score,
                    now,
                    now,
                ),
            )
            connection.executemany(
                "INSERT INTO exam_questions (exam_id, question_id, number, score)"
                " VALUES (?, ?, ?, ?)",
                [(exam_id, item.question_id, item.number, item.score) for item in items],
            )
        row = self.get(exam_id)
        if row is None:  # 刚写进去的卷子读不到只可能是数据库被删了
            raise BankMissing("试卷没能保存")
        return row

    def get(self, exam_id: str) -> ExamRow | None:
        with contextlib.closing(self._connect()) as connection:
            row = connection.execute(
                f"SELECT {_EXAM_COLUMNS} FROM exams e WHERE e.id = ? AND e.owner = ?",
                (exam_id, self.owner()),
            ).fetchone()
        return _exam(row) if row is not None else None

    def history(
        self, *, subject: str | None = None, limit: int = 50, submitted_only: bool = False
    ) -> list[ExamRow]:
        sql = f"SELECT {_EXAM_COLUMNS} FROM exams e WHERE e.owner = ?"
        params: list[Any] = [self.owner()]
        if subject is not None:
            sql += " AND e.subject = ?"
            params.append(subject)
        if submitted_only:
            sql += " AND e.submitted_at IS NOT NULL ORDER BY e.submitted_at DESC LIMIT ?"
        else:
            sql += " ORDER BY e.created_at DESC LIMIT ?"
        params.append(limit)
        with contextlib.closing(self._connect()) as connection:
            rows = connection.execute(sql, params).fetchall()
        return [_exam(row) for row in rows]

    def questions(self, exam_id: str) -> list[ExamQuestion]:
        with contextlib.closing(self._connect()) as connection:
            rows = connection.execute(_QUESTION_SQL, (self.owner(), exam_id)).fetchall()
        return [
            ExamQuestion(
                id=str(row[0]),
                number=int(row[1]),
                score=float(row[2]),
                paper_id=str(row[3]),
                section_id=str(row[4]),
                subject=str(row[5]),
                year=int(row[6]),
                kind=str(row[7]),
                stem=str(row[8]),
                options=_texts(row[9]),
                images=_texts(row[10]),
                tags=_texts(row[11]),
                topic=str(row[12]),
                chapter=row[13],
                verify=str(row[14]),
                retired=bool(row[15]),
            )
            for row in rows
        ]

    def keys(self, exam_id: str) -> dict[str, QuestionKey]:
        """答案、解析和参考答案；只在交卷之后由成绩和导出接口取用。"""
        with contextlib.closing(self._connect()) as connection:
            rows = connection.execute(
                "SELECT q.id, q.answer, q.explanation, q.solution FROM questions q"
                " JOIN exam_questions eq ON eq.question_id = q.id"
                " JOIN exams e ON e.id = eq.exam_id AND e.owner = ?"
                " WHERE eq.exam_id = ?",
                (self.owner(), exam_id),
            ).fetchall()
        return {
            str(row[0]): QuestionKey(
                answer=as_object(_json(row[1])),
                explanation=row[2],
                solution=row[3],
            )
            for row in rows
        }

    # ---- 作答 ----

    def answers(self, exam_id: str) -> dict[str, ExamAnswer]:
        with contextlib.closing(self._connect()) as connection:
            rows = connection.execute(
                "SELECT a.question_id, a.choice, a.text, a.image_path, a.elapsed_ms, a.correct,"
                " a.score, a.observation FROM exam_answers a"
                " JOIN exams e ON e.id = a.exam_id AND e.owner = ? WHERE a.exam_id = ?",
                (self.owner(), exam_id),
            ).fetchall()
        return {str(row[0]): _answer(row) for row in rows}

    def save_answer(
        self,
        exam_id: str,
        question_id: str,
        *,
        choice: int | list[int] | None,
        text: str | None,
        image_path: str | None,
        elapsed_ms: int | None,
        observation: dict[str, Any] | None = None,
    ) -> None:
        if not self._owned(exam_id):
            raise BankMissing("exam not found")
        """按整题覆盖：前端每次提交这一题当前的作答，反复改就是反复覆盖。"""
        with contextlib.closing(self._connect()) as connection, connection:
            connection.execute(
                "INSERT INTO exam_answers (exam_id, question_id, choice, text, image_path,"
                " elapsed_ms, viewed_answer, observation) VALUES (?, ?, ?, ?, ?, ?, 0, ?)"
                " ON CONFLICT (exam_id, question_id) DO UPDATE SET"
                " choice = excluded.choice, text = excluded.text,"
                " image_path = excluded.image_path,"
                " elapsed_ms = COALESCE(excluded.elapsed_ms, exam_answers.elapsed_ms),"
                " observation = COALESCE(excluded.observation, exam_answers.observation)",
                (
                    exam_id,
                    question_id,
                    None if choice is None else json.dumps(choice),
                    text,
                    image_path,
                    elapsed_ms,
                    None if observation is None else json.dumps(observation, ensure_ascii=False),
                ),
            )

    def save_observation(self, exam_id: str, question_id: str, observation: dict[str, Any]) -> None:
        if not self._owned(exam_id):
            raise BankMissing("exam not found")
        """只记行为（还没作答的题也要记）；不会碰作答、分数和批改结果。"""
        with contextlib.closing(self._connect()) as connection, connection:
            connection.execute(
                "INSERT INTO exam_answers (exam_id, question_id, viewed_answer, observation)"
                " VALUES (?, ?, 0, ?)"
                " ON CONFLICT (exam_id, question_id) DO UPDATE SET"
                " observation = excluded.observation",
                (exam_id, question_id, json.dumps(observation, ensure_ascii=False)),
            )

    def save_board_image(self, exam_id: str, image_path: str) -> None:
        if not self._owned(exam_id):
            raise BankMissing("exam not found")
        with contextlib.closing(self._connect()) as connection, connection:
            connection.execute(
                "UPDATE exams SET board_image = ? WHERE id = ?", (image_path, exam_id)
            )

    def save_observation_summary(self, exam_id: str, text: str) -> None:
        if not self._owned(exam_id):
            raise BankMissing("exam not found")
        payload = {"text": text, "generated_at": _now()}
        with contextlib.closing(self._connect()) as connection, connection:
            connection.execute(
                "UPDATE exams SET observation = ? WHERE id = ?",
                (json.dumps(payload, ensure_ascii=False), exam_id),
            )

    def save_result(
        self,
        exam_id: str,
        question_id: str,
        *,
        correct: bool | None,
        score: float | None,
        grade: dict[str, Any] | None,
    ) -> None:
        if not self._owned(exam_id):
            raise BankMissing("exam not found")
        """交卷判分或批改后写回，行不存在（没作答）就先建一行。"""
        with contextlib.closing(self._connect()) as connection, connection:
            connection.execute(
                "INSERT INTO exam_answers (exam_id, question_id, viewed_answer, correct, score,"
                " grade) VALUES (?, ?, 0, ?, ?, ?)"
                " ON CONFLICT (exam_id, question_id) DO UPDATE SET"
                " correct = excluded.correct, score = excluded.score, grade = excluded.grade",
                (
                    exam_id,
                    question_id,
                    None if correct is None else int(correct),
                    score,
                    None if grade is None else json.dumps(grade, ensure_ascii=False),
                ),
            )

    def submit(self, exam_id: str, *, score: float) -> None:
        if not self._owned(exam_id):
            raise BankMissing("exam not found")
        with contextlib.closing(self._connect()) as connection, connection:
            connection.execute(
                "UPDATE exams SET status = 'submitted', submitted_at = ?, score = ?"
                " WHERE id = ? AND owner = ?",
                (_now(), score, exam_id, self.owner()),
            )

    def update_score(self, exam_id: str, *, score: float) -> None:
        if not self._owned(exam_id):
            raise BankMissing("exam not found")
        with contextlib.closing(self._connect()) as connection, connection:
            connection.execute(
                "UPDATE exams SET score = ? WHERE id = ? AND owner = ?",
                (score, exam_id, self.owner()),
            )

    def mark_graded(self, exam_id: str, *, score: float) -> None:
        if not self._owned(exam_id):
            raise BankMissing("exam not found")
        with contextlib.closing(self._connect()) as connection, connection:
            connection.execute(
                "UPDATE exams SET status = 'graded', graded_at = ?, score = ?"
                " WHERE id = ? AND owner = ?",
                (_now(), score, exam_id, self.owner()),
            )

    def delete(self, exam_id: str) -> bool:
        if not self._owned(exam_id):
            return False
        with contextlib.closing(self._connect()) as connection, connection:
            for table in ("exam_answers", "exam_questions"):
                connection.execute(f"DELETE FROM {table} WHERE exam_id = ?", (exam_id,))
            deleted = connection.execute(
                "DELETE FROM exams WHERE id = ? AND owner = ?", (exam_id, self.owner())
            ).rowcount
        return deleted > 0


def _exam(row: tuple[Any, ...]) -> ExamRow:
    return ExamRow(
        id=str(row[0]),
        title=str(row[1]),
        subject=str(row[2]),
        kind=str(row[3]),
        paper_ids=tuple(_texts(row[4])),
        blueprint=as_object(_json(row[5])),
        duration_min=int(row[6]),
        total_score=float(row[7]),
        status=str(row[8]),
        started_at=str(row[9]),
        submitted_at=row[10],
        graded_at=row[11],
        score=row[12],
        created_at=str(row[13]),
        questions=int(row[14]),
        observation=as_object(_json(row[15])) or None,
        board_image=row[16],
    )


def _answer(row: tuple[Any, ...]) -> ExamAnswer:
    return ExamAnswer(
        question_id=str(row[0]),
        choice=_choice(row[1]),
        text=row[2],
        image_path=row[3],
        elapsed_ms=row[4],
        correct=None if row[5] is None else bool(row[5]),
        score=row[6],
        observation=as_object(_json(row[7])) or None,
    )


def public_of(question: ExamQuestion) -> PublicQuestion:
    """卷面题 → 和题库列表同一形状的公开题（接口复用它，天然不带答案）。"""
    return PublicQuestion(
        id=question.id,
        paper_id=question.paper_id,
        section_id=question.section_id,
        subject=question.subject,
        year=question.year,
        number=question.number,
        kind=question.kind,
        score=question.score,
        stem=question.stem,
        options=question.options,
        images=question.images,
        tags=question.tags,
        topic=question.topic,
        chapter=question.chapter,
        verify=question.verify,
        retired=question.retired,
    )
