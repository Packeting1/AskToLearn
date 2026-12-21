"""题库的查询、统计与校对写入。

库由导入命令建立（`python -m asktolearn.bank.cli import`），和记忆库、摘要库互不影响。
文件不存在时要返回 404 而不是自动建一个空库，所以读路径都先看文件在不在。
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import re
import sqlite3
from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any, cast

from asktolearn.bank.models import (
    AnswerShare,
    Attempt,
    BankStats,
    ChapterTopics,
    ImportedPaper,
    ImportedQuestion,
    MarkKind,
    PaperCounts,
    PaperDetail,
    PaperRow,
    PublicQuestion,
    Question,
    QuestionMark,
    RubricRow,
    SectionRow,
    StatGroup,
    StatSample,
    SubjectCoverage,
    TopicCount,
    Verify,
    as_int,
    as_list,
    as_object,
    as_str,
    is_choice,
    parse_choice_letters,
)
from asktolearn.bank.schema import SCHEMA
from asktolearn.bank.topics import attach as attach_topic_functions
from asktolearn.bank.topics import canonical
from asktolearn.services.database import Database
from asktolearn.services.user_context import current_user_key

if TYPE_CHECKING:
    from asktolearn.bank.exam_store import ExamStore

_PAPER_COLUMNS = (
    "p.id, p.subject, p.year, p.title, p.score_total, p.duration_min, p.source, p.imported_at"
)
_PAPER_COUNT = (
    "(SELECT COUNT(*) FROM questions q WHERE q.paper_id = p.id AND q.retired = 0) AS questions"
)
_PUBLIC_FIELDS = (
    "q.id",
    "q.paper_id",
    "q.section_id",
    "p.subject",
    "p.year",
    "q.number",
    "q.kind",
    "q.score",
    "q.stem",
    "q.options",
    "q.images",
    "q.tags",
    "topic_display(p.subject, q.topic)",
    "q.chapter",
    "q.verify",
    "q.retired",
)
_PUBLIC_COLUMNS = ", ".join(_PUBLIC_FIELDS)
# 取公开列的查询会在这几列后面追加自己的列（如材料、已存的文本指纹），下标要从这里算。
_PUBLIC_FIELD_COUNT = len(_PUBLIC_FIELDS)
_FULL_COLUMNS = f"{_PUBLIC_COLUMNS}, q.answer, q.explanation, q.solution, q.source"
_SECTION_COLUMNS = "id, idx, title, kind, score, material, instructions"

# 选择题为 1 个正确选项（单选/选择/完形/阅读/新题型），多的算多选，其余算文本题。
_CHOICE_LENGTH = "json_array_length(q.answer, '$.choices')"
# 一行都没有时 SUM 是 NULL（筛到空集合就是这样），所以每项都要 COALESCE。
# LEFT JOIN 的试卷还带着一行空题，用 q.id IS NULL 把它排除；INNER JOIN 下这段判断不起作用。
_COUNT_COLUMNS = (
    "COUNT(q.id) AS questions,"
    " COALESCE(SUM(CASE WHEN q.id IS NULL THEN 0 ELSE COALESCE(q.score, 0) END), 0) AS score,"
    f" COALESCE(SUM(CASE WHEN q.id IS NULL THEN 0 WHEN {_CHOICE_LENGTH} = 1 THEN 1 ELSE 0 END), 0)"
    " AS single,"
    f" COALESCE(SUM(CASE WHEN q.id IS NULL THEN 0 WHEN {_CHOICE_LENGTH} > 1 THEN 1 ELSE 0 END), 0)"
    " AS multiple,"
    " COALESCE(SUM(CASE WHEN q.id IS NULL THEN 0"
    " WHEN json_type(q.answer, '$.choices') = 'array' THEN 0 ELSE 1 END), 0) AS text"
)
# 考点按标签匹配：标签里除了细的考点，还有「高数」「马原」这样的大类，学生和模型都按它们问。
# 标签存的是来源的原写法，所以再按归并键比一次（`topic_key` 由 bank/topics.py 装在连接上）。
_TOPIC_MATCH = "EXISTS (SELECT 1 FROM json_each(q.tags) WHERE value = ? OR topic_key(value) = ?)"
# 408 的章原来也只是一个标签（tags[1]），所以按章筛选同样走标签，老库不用回填。
_CHAPTER_MATCH = "EXISTS (SELECT 1 FROM json_each(q.tags) WHERE value = ?)"
_MARK_MATCH = (
    "EXISTS (SELECT 1 FROM question_marks m"
    " WHERE m.question_id = q.id AND m.owner = ? AND m.kind = ?)"
)
_ANSWER_KEY = (
    "CASE WHEN json_type(q.answer, '$.choices') = 'array' THEN"
    " (SELECT group_concat(char(65 + value), '') FROM"
    " (SELECT value FROM json_each(q.answer, '$.choices') ORDER BY value))"
    " ELSE '文本' END"
)


class BankMissing(Exception):
    """题库文件不存在（还没导入）。接口把它翻成 404。"""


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


def _answer(value: object) -> dict[str, Any]:
    return as_object(_json(value))


def _paper(row: tuple[Any, ...]) -> PaperRow:
    return PaperRow(
        id=str(row[0]),
        subject=str(row[1]),
        year=int(row[2]),
        title=str(row[3]),
        score_total=row[4],
        duration_min=row[5],
        source=row[6],
        imported_at=str(row[7]),
        questions=int(row[8]),
    )


def _section(row: tuple[Any, ...], questions: tuple[PublicQuestion, ...]) -> SectionRow:
    return SectionRow(
        id=str(row[0]),
        idx=int(row[1]),
        title=str(row[2]),
        kind=str(row[3]),
        score=row[4],
        material=row[5],
        instructions=row[6],
        questions=questions,
    )


def _public(row: tuple[Any, ...]) -> PublicQuestion:
    return PublicQuestion(
        id=str(row[0]),
        paper_id=str(row[1]),
        section_id=str(row[2]),
        subject=str(row[3]),
        year=int(row[4]),
        number=int(row[5]),
        kind=str(row[6]),
        score=row[7],
        stem=str(row[8]),
        options=_texts(row[9]),
        images=_texts(row[10]),
        tags=_texts(row[11]),
        topic=str(row[12]),
        chapter=row[13],
        verify=str(row[14]),
        retired=bool(row[15]),
    )


def _question(row: tuple[Any, ...]) -> Question:
    return Question(
        id=str(row[0]),
        paper_id=str(row[1]),
        section_id=str(row[2]),
        subject=str(row[3]),
        year=int(row[4]),
        number=int(row[5]),
        kind=str(row[6]),
        score=row[7],
        stem=str(row[8]),
        options=_texts(row[9]),
        images=_texts(row[10]),
        tags=_texts(row[11]),
        topic=str(row[12]),
        chapter=row[13],
        verify=str(row[14]),
        retired=bool(row[15]),
        answer=_answer(row[16]),
        explanation=row[17],
        solution=row[18],
        source=row[19],
    )


def _stat_group(row: tuple[Any, ...]) -> StatGroup:
    return StatGroup(
        key=str(row[0]),
        questions=int(row[1]),
        score=float(row[2]),
        # 单选和多选分开数，报告里也合成一组「选择题」。
        choice=int(row[3]) + int(row[4]),
        text=int(row[5]),
    )


def migrate_chapter(connection: sqlite3.Connection) -> None:
    """补新增的列：老库补 `questions.chapter`、考试观察字段和用户归属列。

    先无锁查一次列：绝大多数启动都不需要迁移，读接口不该为了这一下拉一次写锁（题库放在
    只读卷上时更不能因为迁移而让整个 /bank 起不来）。真要迁移时再拿写锁重查，同时迁移的
    后到者看到的是新列。补 `chapter` 时顺带重算一次词表，升级后没重新导入的科目也能有考点。
    作答、标记和考试增加 `owner`：旧单用户数据归空所有者，新的用户数据按用户键隔离。
    """
    questions = {row[1] for row in connection.execute("PRAGMA table_info(questions)")}
    exams = {row[1] for row in connection.execute("PRAGMA table_info(exams)")}
    answers = {row[1] for row in connection.execute("PRAGMA table_info(exam_answers)")}
    attempts = {row[1] for row in connection.execute("PRAGMA table_info(attempts)")}
    marks = {row[1] for row in connection.execute("PRAGMA table_info(question_marks)")}
    pending = (
        "chapter" not in questions
        or "observation" not in exams
        or "board_image" not in exams
        or "owner" not in exams
        or "observation" not in answers
        or "owner" not in attempts
        or "owner" not in marks
    )
    if not pending:
        return
    connection.execute("BEGIN IMMEDIATE")
    try:
        questions = {row[1] for row in connection.execute("PRAGMA table_info(questions)")}
        exams = {row[1] for row in connection.execute("PRAGMA table_info(exams)")}
        answers = {row[1] for row in connection.execute("PRAGMA table_info(exam_answers)")}
        attempts = {row[1] for row in connection.execute("PRAGMA table_info(attempts)")}
        marks = {row[1] for row in connection.execute("PRAGMA table_info(question_marks)")}
        if "chapter" not in questions:
            connection.execute("ALTER TABLE questions ADD COLUMN chapter TEXT")
            # 词表可能只被上一次失败的迁移写了一部分，重算比补缺更稳。
            connection.execute("DELETE FROM topics")
            connection.execute(
                "INSERT INTO topics (subject, chapter, topic, questions)"
                " SELECT p.subject, COALESCE(q.chapter, ''), q.topic, COUNT(*)"
                " FROM questions q JOIN papers p ON p.id = q.paper_id"
                " WHERE q.retired = 0 AND q.topic <> ''"
                " GROUP BY p.subject, COALESCE(q.chapter, ''), q.topic"
            )
        if "observation" not in exams:
            connection.execute("ALTER TABLE exams ADD COLUMN observation TEXT")
        if "board_image" not in exams:
            connection.execute("ALTER TABLE exams ADD COLUMN board_image TEXT")
        if "owner" not in exams:
            connection.execute("ALTER TABLE exams ADD COLUMN owner TEXT NOT NULL DEFAULT ''")
        if "observation" not in answers:
            connection.execute("ALTER TABLE exam_answers ADD COLUMN observation TEXT")
        if "owner" not in attempts:
            connection.execute(
                "CREATE TABLE attempts_new ("
                " owner TEXT NOT NULL DEFAULT '', id TEXT NOT NULL, question_id TEXT NOT NULL,"
                " mode TEXT NOT NULL, exam_id TEXT, choice TEXT, text TEXT, image_path TEXT,"
                " elapsed_ms INTEGER, viewed_answer INTEGER NOT NULL DEFAULT 0, correct INTEGER,"
                " score REAL, max_score REAL, grade TEXT, created_at TEXT NOT NULL,"
                " PRIMARY KEY (owner, id))"
            )
            connection.execute(
                "INSERT INTO attempts_new (owner, id, question_id, mode, exam_id, choice, text,"
                " image_path, elapsed_ms, viewed_answer, correct, score, max_score, grade,"
                " created_at) SELECT '', id, question_id, mode, exam_id, choice, text,"
                " image_path, elapsed_ms, viewed_answer, correct, score, max_score, grade,"
                " created_at FROM attempts"
            )
            connection.execute("DROP TABLE attempts")
            connection.execute("ALTER TABLE attempts_new RENAME TO attempts")
            connection.execute(
                "CREATE INDEX IF NOT EXISTS attempts_question"
                " ON attempts (owner, question_id, created_at)"
            )
        if "owner" not in marks:
            connection.execute(
                "CREATE TABLE question_marks_new ("
                " owner TEXT NOT NULL DEFAULT '', question_id TEXT NOT NULL, kind TEXT NOT NULL,"
                " note TEXT, created_at TEXT NOT NULL, PRIMARY KEY (owner, question_id))"
            )
            connection.execute(
                "INSERT INTO question_marks_new (owner, question_id, kind, note, created_at)"
                " SELECT '', question_id, kind, note, created_at FROM question_marks"
            )
            connection.execute("DROP TABLE question_marks")
            connection.execute("ALTER TABLE question_marks_new RENAME TO question_marks")
        connection.commit()
    except sqlite3.Error:
        connection.rollback()
        raise


def _like(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _filters(
    *,
    subject: str | None = None,
    year: int | None = None,
    kind: str | None = None,
    topic: str | None = None,
    chapter: str | None = None,
    query: str | None = None,
    since: int | None = None,
    until: int | None = None,
    mark: str | None = None,
    owner: str = "",
) -> tuple[str, list[Any]]:
    """列表、搜索和统计共用的筛选条件；作废的题一律不算。"""
    where = ["q.retired = 0"]
    params: list[Any] = []
    if subject is not None:
        where.append("p.subject = ?")
        params.append(subject)
    if year is not None:
        where.append("p.year = ?")
        params.append(year)
    if since is not None:
        where.append("p.year >= ?")
        params.append(since)
    if until is not None:
        where.append("p.year <= ?")
        params.append(until)
    if kind is not None:
        where.append("q.kind = ?")
        params.append(kind)
    if topic is not None:
        where.append(_TOPIC_MATCH)
        params.extend((topic, canonical(topic)))
    if chapter is not None:
        where.append(_CHAPTER_MATCH)
        params.append(chapter)
    if mark is not None:
        where.append(_MARK_MATCH)
        params.extend((owner, mark))
    if query:
        pattern = f"%{_like(query)}%"
        # 和 search_keywords 同一口径：题干、选项、考点都算命中，否则没配嵌入时同一个搜索框
        # 搜不到只在选项里出现的词。
        where.append(
            "(q.stem LIKE ? ESCAPE '\\' OR q.options LIKE ? ESCAPE '\\'"
            " OR q.topic LIKE ? ESCAPE '\\')"
        )
        params.extend((pattern, pattern, pattern))
    return " AND ".join(where), params


# 答案图片的文件名：客户端给的 attempt_id 只能留下这些字符。
_SAFE_NAME = re.compile(r"[^A-Za-z0-9_-]+")


class BankStore:
    def __init__(self, path: Path, assets: Path, report_path: Path | None = None) -> None:
        self.path = path
        self.assets = assets
        self.report_path = report_path
        self._db = Database(path, SCHEMA, migrate_chapter)
        # 考试存储和这份题库共用路径；按请求新建会每次都跑建表和迁移，还抢写锁。
        self._exams: ExamStore | None = None

    def owner(self) -> str:
        """当前请求的用户键；没有请求上下文（直接构造 store、旧数据）时是空串。"""
        return current_user_key()

    def exam_store(self) -> ExamStore:
        """考试存储，一个 BankStore 只建一次：按请求新建会每次都跑建表和迁移、抢写锁。"""
        if self._exams is None:
            from asktolearn.bank.exam_store import ExamStore

            self._exams = ExamStore(self)
        return self._exams

    # ---- 可用性与导入 ----

    def ready(self) -> bool:
        """库存在且至少有一份试卷。`/capabilities` 用它决定是否显示「真题」入口。"""
        if not self.path.exists():
            return False
        try:
            with contextlib.closing(self._db.connect()) as connection:
                return connection.execute("SELECT 1 FROM papers LIMIT 1").fetchone() is not None
        except sqlite3.Error:
            return False

    def _connect(self) -> sqlite3.Connection:
        if not self.path.exists():
            raise BankMissing("还没有导入题库：先在后端运行导入命令（见 AGENTS.md）")
        return attach_topic_functions(self._db.connect())

    def save_paper(self, paper: ImportedPaper) -> None:
        """一份试卷一个事务；`verify='manual'` 的题原样保留（连同作废标记）。"""
        now = _now()
        with contextlib.closing(self._db.connect()) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            connection.execute(
                "INSERT INTO papers (id, subject, year, title, score_total, duration_min,"
                " source, imported_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
                " ON CONFLICT (id) DO UPDATE SET subject = excluded.subject,"
                " year = excluded.year, title = excluded.title,"
                " score_total = excluded.score_total, duration_min = excluded.duration_min,"
                " source = excluded.source, imported_at = excluded.imported_at",
                (
                    paper.id,
                    paper.subject,
                    paper.year,
                    paper.title,
                    paper.score_total,
                    paper.duration_min,
                    paper.source,
                    now,
                ),
            )
            for index, section in enumerate(paper.sections, start=1):
                section_id = f"{paper.id}-s{index}"
                connection.execute(
                    "INSERT INTO sections (id, paper_id, idx, title, kind, score, material,"
                    " instructions) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
                    " ON CONFLICT (id) DO UPDATE SET paper_id = excluded.paper_id,"
                    " idx = excluded.idx, title = excluded.title, kind = excluded.kind,"
                    " score = excluded.score, material = excluded.material,"
                    " instructions = excluded.instructions",
                    (
                        section_id,
                        paper.id,
                        index,
                        section.title,
                        section.kind,
                        section.score,
                        section.material,
                        section.instructions,
                    ),
                )
                for item in section.questions:
                    self._save_question(connection, paper, section_id, item, now)
            self._retire_missing_questions(
                connection,
                paper.id,
                [f"{paper.id}-{item.number}" for item in paper.questions],
            )
            self._rebuild_topics(connection, paper.subject)

    @staticmethod
    def _retire_missing_questions(
        connection: sqlite3.Connection, paper_id: str, question_ids: Sequence[str]
    ) -> None:
        """源里已经没有的题标成作废：统计、搜索和词表不再数它，作答与修订记录都还在。

        人工校对过的题（`verify='manual'`）不在此列：它是本地修过的数据和人工判断，
        不能因为来源那边暂时缺了一道就被藏起来。
        """
        connection.execute(
            "UPDATE questions SET retired = 1 WHERE paper_id = ? AND verify <> 'manual'"
            " AND id NOT IN (SELECT value FROM json_each(?))",
            (paper_id, json.dumps(list(question_ids), ensure_ascii=False)),
        )

    @staticmethod
    def _rebuild_topics(connection: sqlite3.Connection, subject: str) -> None:
        """按这一科现有的题重算词表：导入可能新增题、改考点，也可能把题标成作废。

        只动这一科，别的科不受影响；同一事务里做，导入失败时词表和题一起回滚。
        """
        connection.execute("DELETE FROM topics WHERE subject = ?", (subject,))
        connection.execute(
            "INSERT INTO topics (subject, chapter, topic, questions)"
            " SELECT p.subject, COALESCE(q.chapter, ''), q.topic, COUNT(*)"
            " FROM questions q JOIN papers p ON p.id = q.paper_id"
            " WHERE p.subject = ? AND q.retired = 0 AND q.topic <> ''"
            " GROUP BY p.subject, COALESCE(q.chapter, ''), q.topic",
            (subject,),
        )

    @staticmethod
    def _save_question(
        connection: sqlite3.Connection,
        paper: ImportedPaper,
        section_id: str,
        item: ImportedQuestion,
        now: str,
    ) -> None:
        question_id = f"{paper.id}-{item.number}"
        existing = connection.execute(
            "SELECT verify FROM questions WHERE id = ?", (question_id,)
        ).fetchone()
        if existing is not None and existing[0] == "manual":
            return
        connection.execute(
            "INSERT INTO questions (id, paper_id, section_id, number, kind, score, stem, options,"
            " answer, explanation, solution, images, tags, topic, chapter, source, verify,"
            " retired, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)"
            " ON CONFLICT (id) DO UPDATE SET paper_id = excluded.paper_id,"
            " section_id = excluded.section_id, number = excluded.number, kind = excluded.kind,"
            " score = excluded.score, stem = excluded.stem, options = excluded.options,"
            " answer = excluded.answer, explanation = excluded.explanation,"
            " solution = excluded.solution, images = excluded.images, tags = excluded.tags,"
            " topic = excluded.topic, chapter = excluded.chapter, source = excluded.source,"
            " verify = excluded.verify",
            (
                question_id,
                paper.id,
                section_id,
                item.number,
                item.kind,
                item.score,
                item.stem,
                json.dumps(list(item.options), ensure_ascii=False),
                json.dumps(item.answer, ensure_ascii=False),
                item.explanation,
                item.solution,
                json.dumps(list(item.images), ensure_ascii=False),
                json.dumps(list(item.tags), ensure_ascii=False),
                item.topic,
                item.chapter,
                item.source,
                item.verify,
                now,
            ),
        )

    # ---- 读 ----

    def papers(self, subject: str | None = None) -> list[PaperRow]:
        sql = f"SELECT {_PAPER_COLUMNS}, {_PAPER_COUNT} FROM papers p"
        params: list[Any] = []
        if subject is not None:
            sql += " WHERE p.subject = ?"
            params.append(subject)
        sql += " ORDER BY p.subject, p.year"
        with contextlib.closing(self._connect()) as connection:
            rows = connection.execute(sql, params).fetchall()
        return [_paper(row) for row in rows]

    def paper(self, paper_id: str) -> PaperDetail | None:
        with contextlib.closing(self._connect()) as connection:
            row = connection.execute(
                f"SELECT {_PAPER_COLUMNS}, {_PAPER_COUNT} FROM papers p WHERE p.id = ?",
                (paper_id,),
            ).fetchone()
            if row is None:
                return None
            sections = connection.execute(
                f"SELECT {_SECTION_COLUMNS} FROM sections WHERE paper_id = ? ORDER BY idx",
                (paper_id,),
            ).fetchall()
            questions = connection.execute(
                f"SELECT {_PUBLIC_COLUMNS} FROM questions q JOIN papers p ON p.id = q.paper_id"
                " WHERE q.paper_id = ? AND q.retired = 0 ORDER BY q.number",
                (paper_id,),
            ).fetchall()
        by_section: dict[str, list[PublicQuestion]] = {}
        for question in map(_public, questions):
            by_section.setdefault(question.section_id, []).append(question)
        return PaperDetail(
            paper=_paper(row),
            sections=tuple(
                _section(section, tuple(by_section.get(str(section[0]), [])))
                for section in sections
            ),
        )

    def topics(self, subject: str) -> list[ChapterTopics]:
        """该科的考点受控词表：408 有章分组，其它科只有一章（空名字）。

        导入时按该科的题重算；老库由 `migrate_chapter` 补一次，之后没导入过也不会是空的。
        写法不同的同一考点（见 `bank/topics.py`）在这里并成一项，题数相加。
        """
        with contextlib.closing(self._connect()) as connection:
            rows = connection.execute(
                "SELECT chapter, topic_display(subject, topic) AS shown, SUM(questions) AS total"
                " FROM topics WHERE subject = ? GROUP BY chapter, shown"
                " ORDER BY chapter, total DESC, shown",
                (subject,),
            ).fetchall()
        grouped: dict[str, list[TopicCount]] = {}
        for row in rows:
            grouped.setdefault(str(row[0]), []).append(TopicCount(str(row[1]), int(row[2])))
        return [ChapterTopics(chapter, tuple(topics)) for chapter, topics in grouped.items()]

    def questions(
        self,
        *,
        subject: str | None = None,
        year: int | None = None,
        kind: str | None = None,
        topic: str | None = None,
        chapter: str | None = None,
        query: str | None = None,
        mark: str | None = None,
        limit: int = 20,
        offset: int = 0,
    ) -> tuple[list[PublicQuestion], int]:
        clause, params = _filters(
            subject=subject,
            year=year,
            kind=kind,
            topic=topic,
            chapter=chapter,
            query=query,
            mark=mark,
            owner=self.owner(),
        )
        source = f" FROM questions q JOIN papers p ON p.id = q.paper_id WHERE {clause}"
        with contextlib.closing(self._connect()) as connection:
            total = connection.execute(f"SELECT COUNT(*){source}", params).fetchone()
            rows = connection.execute(
                f"SELECT {_PUBLIC_COLUMNS}{source} ORDER BY p.subject, p.year, q.number"
                " LIMIT ? OFFSET ?",
                [*params, limit, offset],
            ).fetchall()
        return [_public(row) for row in rows], int(total[0]) if total else 0

    def find(
        self,
        *,
        subject: str | None = None,
        year: int | None = None,
        kind: str | None = None,
        topic: str | None = None,
        chapter: str | None = None,
        query: str | None = None,
        limit: int = 5,
        offset: int = 0,
    ) -> tuple[list[Question], int]:
        """带答案的题，给 agent 取真题讲解用；客户端拿不到这条路径。"""
        clause, params = _filters(
            subject=subject, year=year, kind=kind, topic=topic, chapter=chapter, query=query
        )
        source = f" FROM questions q JOIN papers p ON p.id = q.paper_id WHERE {clause}"
        with contextlib.closing(self._connect()) as connection:
            total = connection.execute(f"SELECT COUNT(*){source}", params).fetchone()
            rows = connection.execute(
                f"SELECT {_FULL_COLUMNS}{source} ORDER BY p.subject, p.year, q.number"
                " LIMIT ? OFFSET ?",
                [*params, limit, offset],
            ).fetchall()
        return [_question(row) for row in rows], int(total[0]) if total else 0

    def question(self, question_id: str) -> Question | None:
        with contextlib.closing(self._connect()) as connection:
            row = connection.execute(
                f"SELECT {_FULL_COLUMNS} FROM questions q JOIN papers p ON p.id = q.paper_id"
                " WHERE q.id = ?",
                (question_id,),
            ).fetchone()
        return _question(row) if row is not None else None

    def section(self, section_id: str) -> SectionRow | None:
        """大题本身，不带小题；材料和说明在这里。"""
        with contextlib.closing(self._connect()) as connection:
            row = connection.execute(
                f"SELECT {_SECTION_COLUMNS} FROM sections WHERE id = ?", (section_id,)
            ).fetchone()
        return _section(row, ()) if row is not None else None

    def review(self, verify: str, limit: int = 50, offset: int = 0) -> list[Question]:
        with contextlib.closing(self._connect()) as connection:
            rows = connection.execute(
                f"SELECT {_FULL_COLUMNS} FROM questions q JOIN papers p ON p.id = q.paper_id"
                " WHERE q.verify = ? ORDER BY p.subject, p.year, q.number LIMIT ? OFFSET ?",
                (verify, limit, offset),
            ).fetchall()
        return [_question(row) for row in rows]

    def stats(
        self,
        *,
        subject: str | None = None,
        by: str = "year",
        topic: str | None = None,
        since: int | None = None,
        until: int | None = None,
    ) -> BankStats:
        clause, params = _filters(subject=subject, topic=topic, since=since, until=until)
        base = " FROM questions q JOIN papers p ON p.id = q.paper_id"
        # 按标签分组时一道题会展开成多行；合计、答案分布和样本数仍按题数算。
        source = f"{base}, json_each(q.tags) AS tag" if by == "tag" else base
        source += f" WHERE {clause}"
        per_question = f"{base} WHERE {clause}"
        group_by = {
            "year": "CAST(p.year AS TEXT)",
            "kind": "q.kind",
            "tag": "topic_display(p.subject, tag.value)",
            "answer": _ANSWER_KEY,
        }[by]
        with contextlib.closing(self._connect()) as connection:
            total = connection.execute(
                f"SELECT '合计' AS k, {_COUNT_COLUMNS}{per_question}", params
            ).fetchone()
            papers = connection.execute(
                f"SELECT COUNT(DISTINCT p.id){per_question}", params
            ).fetchone()
            groups = connection.execute(
                f"SELECT {group_by} AS k, {_COUNT_COLUMNS}{source}"
                " GROUP BY k ORDER BY questions DESC, k",
                params,
            ).fetchall()
            answers = connection.execute(
                f"SELECT {_ANSWER_KEY} AS k, COUNT(*){per_question} GROUP BY k ORDER BY k", params
            ).fetchall()
            coverage = connection.execute(
                "SELECT p.subject, p.year, COUNT(q.id) FROM papers p"
                " LEFT JOIN questions q ON q.paper_id = p.id AND q.retired = 0"
                " GROUP BY p.subject, p.year ORDER BY p.subject, p.year"
            ).fetchall()
        counted = _stat_group(total) if total is not None else StatGroup("合计", 0, 0.0, 0, 0)
        return BankStats(
            sample=StatSample(int(papers[0]) if papers else 0, counted.questions),
            total=counted,
            groups=tuple(_stat_group(row) for row in groups),
            answers=tuple(AnswerShare(str(row[0]), int(row[1])) for row in answers),
            coverage=_coverage(coverage),
        )

    def summary(self) -> list[PaperCounts]:
        """每份试卷的题数、题型分布、缺答案数和素材数，导入报告用。

        题数口径和 `/bank/stats` 共用 `_COUNT_COLUMNS`，两处报出来的数不会漂。
        """
        with contextlib.closing(self._connect()) as connection:
            rows = connection.execute(
                "SELECT p.id, p.subject, p.year, p.title,"
                f" {_COUNT_COLUMNS},"
                " COALESCE(SUM(CASE WHEN q.verify = 'missing_answer' THEN 1 ELSE 0 END), 0),"
                " COALESCE(SUM(json_array_length(q.images)), 0)"
                " FROM papers p LEFT JOIN questions q ON q.paper_id = p.id AND q.retired = 0"
                " GROUP BY p.id ORDER BY p.subject, p.year"
            ).fetchall()
            kinds: dict[str, list[tuple[str, int]]] = {}
            for paper_id, kind, count in connection.execute(
                "SELECT paper_id, kind, COUNT(*) FROM questions WHERE retired = 0"
                " GROUP BY paper_id, kind ORDER BY COUNT(*) DESC, kind"
            ).fetchall():
                kinds.setdefault(str(paper_id), []).append((str(kind), int(count)))
        return [
            PaperCounts(
                id=str(row[0]),
                subject=str(row[1]),
                year=int(row[2]),
                title=str(row[3]),
                questions=int(row[4]),
                single=int(row[6]),
                multiple=int(row[7]),
                text=int(row[8]),
                missing_answer=int(row[9]),
                assets=int(row[10]),
                kinds=tuple(kinds.get(str(row[0]), [])),
            )
            for row in rows
        ]

    def report(self) -> dict[str, Any] | None:
        if self.report_path is None or not self.report_path.exists():
            return None
        try:
            payload = json.loads(self.report_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        return as_object(payload) or None

    # ---- 校对 ----

    def patch(
        self,
        question_id: str,
        *,
        stem: str | None = None,
        answer: str | dict[str, Any] | None = None,
        explanation: str | None = None,
        verify: Verify | None = None,
        retired: bool | None = None,
    ) -> Question | None:
        """改答案会自动置 `verify='manual'`；显式给了 verify 时以给的为准。"""
        current = self.question(question_id)
        if current is None:
            return None
        fields: dict[str, Any] = {}
        if stem is not None:
            fields["stem"] = stem
        if explanation is not None:
            fields["explanation"] = explanation
        if answer is not None:
            fields["answer"] = json.dumps(_normalize_answer(answer, current), ensure_ascii=False)
            if verify is None:
                verify = "manual"
        if verify is not None:
            fields["verify"] = verify
        if retired is not None:
            fields["retired"] = int(retired)
        if not fields:
            return current
        assignments = ", ".join(f"{name} = ?" for name in fields)
        old = {
            "stem": current.stem,
            "answer": json.dumps(current.answer, ensure_ascii=False, sort_keys=True),
            "explanation": current.explanation or "",
            "verify": current.verify,
            "retired": str(int(current.retired)),
        }
        changed = {
            name: (old[name], _revision_value(name, value))
            for name, value in fields.items()
            if old[name] != _revision_value(name, value)
        }
        with contextlib.closing(self._connect()) as connection, connection:
            connection.execute(
                f"UPDATE questions SET {assignments} WHERE id = ?",
                (*fields.values(), question_id),
            )
            at = _now()
            connection.executemany(
                "INSERT INTO question_revisions (question_id, field, old_value, new_value, at)"
                " VALUES (?, ?, ?, ?, ?)",
                [
                    (question_id, name, before, after, at)
                    for name, (before, after) in changed.items()
                ],
            )
            if "retired" in fields:
                # 作废的题不进词表，改完之后马上重算，省得等下一个人重新导入才准。
                self._rebuild_topics(connection, current.subject)
        return self.question(question_id)

    def revisions(self, question_id: str) -> list[tuple[str, str, str, str]]:
        """这道题的人工修订历史，旧的在前：(field, old, new, at)。"""
        with contextlib.closing(self._connect()) as connection:
            rows = connection.execute(
                "SELECT field, old_value, new_value, at FROM question_revisions"
                " WHERE question_id = ? ORDER BY id",
                (question_id,),
            ).fetchall()
        return [(str(row[0]), str(row[1] or ""), str(row[2] or ""), str(row[3])) for row in rows]

    # ---- 标记 ----

    def set_mark(self, question_id: str, kind: MarkKind | None, note: str | None = None) -> None:
        """一题一个标记；`kind` 为 None 就是清除。"""
        owner = self.owner()
        with contextlib.closing(self._connect()) as connection, connection:
            if kind is None:
                connection.execute(
                    "DELETE FROM question_marks WHERE owner = ? AND question_id = ?",
                    (owner, question_id),
                )
                return
            connection.execute(
                "INSERT INTO question_marks (owner, question_id, kind, note, created_at)"
                " VALUES (?, ?, ?, ?, ?) ON CONFLICT (owner, question_id) DO UPDATE SET"
                " kind = excluded.kind, note = excluded.note, created_at = excluded.created_at",
                (owner, question_id, kind, note, _now()),
            )

    def marks(
        self, *, kind: MarkKind | None = None, subject: str | None = None
    ) -> list[QuestionMark]:
        """标记过的题（作废的不算），新标的在前。"""
        owner = self.owner()
        clause, params = _filters(subject=subject, owner=owner)
        clause += " AND m.owner = ?"
        params.append(owner)
        if kind is not None:
            clause += " AND m.kind = ?"
            params.append(kind)
        with contextlib.closing(self._connect()) as connection:
            rows = connection.execute(
                "SELECT m.question_id, m.kind, m.note, m.created_at FROM question_marks m"
                " JOIN questions q ON q.id = m.question_id JOIN papers p ON p.id = q.paper_id"
                f" WHERE {clause} ORDER BY m.created_at DESC, m.question_id",
                params,
            ).fetchall()
        return [QuestionMark(str(r[0]), cast(MarkKind, r[1]), r[2], str(r[3])) for r in rows]

    def recommend_pool(
        self, *, subject: str | None = None, askable: bool = False
    ) -> list[tuple[str, str, str, int | None]]:
        owner = self.owner()
        clause, params = _filters(subject=subject, owner=owner)
        clause += " AND q.verify <> 'missing_answer'"
        if askable:
            clause += (
                " AND json_array_length(q.answer, '$.choices') > 0"
                " AND json_array_length(q.options) > 0"
            )
        with contextlib.closing(self._connect()) as connection:
            rows = connection.execute(
                "SELECT q.id, topic_key(q.topic), topic_display(p.subject, q.topic),"
                " (SELECT COALESCE(a.correct, -1) FROM attempts a WHERE a.question_id = q.id"
                " AND a.owner = ? ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1)"
                f" FROM questions q JOIN papers p ON p.id = q.paper_id WHERE {clause}",
                [owner, *params],
            ).fetchall()
        return [(str(r[0]), str(r[1]), str(r[2]), r[3]) for r in rows]

    # ---- 作答与评分表 ----

    def save_attempt(self, attempt: Attempt, *, overwrite: bool = False) -> bool:
        """记一次作答，返回是否新写入；`overwrite` 用于批改把得分补进同一行。"""
        values = (
            self.owner(),
            attempt.id,
            attempt.question_id,
            attempt.mode,
            attempt.exam_id,
            None if attempt.choice is None else json.dumps(attempt.choice),
            attempt.text,
            attempt.image_path,
            attempt.elapsed_ms,
            int(attempt.viewed_answer),
            None if attempt.correct is None else int(attempt.correct),
            attempt.score,
            attempt.max_score,
            None if attempt.grade is None else json.dumps(attempt.grade, ensure_ascii=False),
            attempt.created_at,
        )
        statement = (
            "INSERT INTO attempts (owner, id, question_id, mode, exam_id, choice, text, image_path,"
            " elapsed_ms, viewed_answer, correct, score, max_score, grade, created_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        )
        if overwrite:
            statement += (
                " ON CONFLICT (owner, id) DO UPDATE SET correct = excluded.correct,"
                " score = excluded.score, max_score = excluded.max_score,"
                " grade = excluded.grade, image_path = excluded.image_path,"
                " text = COALESCE(excluded.text, attempts.text),"
                " elapsed_ms = COALESCE(excluded.elapsed_ms, attempts.elapsed_ms),"
                " viewed_answer = excluded.viewed_answer"
            )
        else:
            statement += " ON CONFLICT (owner, id) DO NOTHING"
        with contextlib.closing(self._connect()) as connection, connection:
            return connection.execute(statement, values).rowcount > 0

    def attempt_question_ids(self, attempt_ids: Sequence[str]) -> dict[str, str]:
        """一批作答 id → 题目 id。错题列表一次查完，别为每条错题各开一个连接。"""
        if not attempt_ids:
            return {}
        marks = ", ".join("?" * len(attempt_ids))
        with contextlib.closing(self._connect()) as connection:
            rows = connection.execute(
                f"SELECT id, question_id FROM attempts WHERE owner = ? AND id IN ({marks})",
                [self.owner(), *attempt_ids],
            ).fetchall()
        return {str(row[0]): str(row[1]) for row in rows}

    def attempt_details(self, ids: list[str]) -> list[tuple[Attempt, Question]]:
        """Only hydrate attempts already present in the learner's retained history."""
        if not ids:
            return []
        with contextlib.closing(self._connect()) as connection:
            rows = connection.execute(
                "SELECT a.id, a.question_id, a.mode, a.exam_id, a.choice, a.text,"
                " a.image_path, a.elapsed_ms, a.viewed_answer, a.correct, a.score,"
                " a.max_score, a.grade, a.created_at, "
                f"{_FULL_COLUMNS} FROM attempts a"
                " JOIN questions q ON q.id = a.question_id"
                " JOIN papers p ON p.id = q.paper_id"
                " WHERE a.owner = ? AND a.id IN (SELECT value FROM json_each(?))",
                (self.owner(), json.dumps(ids)),
            ).fetchall()
        history: list[tuple[Attempt, Question]] = []
        for row in rows:
            raw_choice = _json(row[4])
            choice = (
                None
                if raw_choice is None
                else [index for index in map(as_int, as_list(raw_choice)) if index is not None]
            )
            attempt = Attempt(
                id=str(row[0]),
                question_id=str(row[1]),
                mode=str(row[2]),
                exam_id=row[3],
                choice=choice,
                text=row[5],
                image_path=row[6],
                elapsed_ms=row[7],
                viewed_answer=bool(row[8]),
                correct=None if row[9] is None else bool(row[9]),
                score=row[10],
                max_score=row[11],
                grade=as_object(_json(row[12])) or None,
                created_at=str(row[13]),
            )
            history.append((attempt, _question(row[14:])))
        return history

    def attempt(self, attempt_id: str) -> Attempt | None:
        with contextlib.closing(self._connect()) as connection:
            row = connection.execute(
                "SELECT id, question_id, mode, exam_id, choice, text, image_path, elapsed_ms,"
                " viewed_answer, correct, score, max_score, grade, created_at"
                " FROM attempts WHERE owner = ? AND id = ?",
                (self.owner(), attempt_id),
            ).fetchone()
        if row is None:
            return None
        choice = (
            None
            if row[4] is None
            else [index for index in map(as_int, as_list(_json(row[4]))) if index is not None]
        )
        return Attempt(
            id=str(row[0]),
            question_id=str(row[1]),
            mode=str(row[2]),
            exam_id=row[3],
            choice=choice,
            text=row[5],
            image_path=row[6],
            elapsed_ms=row[7],
            viewed_answer=bool(row[8]),
            correct=None if row[9] is None else bool(row[9]),
            score=row[10],
            max_score=row[11],
            grade=as_object(_json(row[12])) or None,
            created_at=str(row[13]),
        )

    def save_answer_image(self, attempt_id: str, data: bytes, suffix: str) -> str:
        """学生答案的图片存进素材目录的 answers/，返回相对路径。

        文件名从 attempt_id 派生并清掉不安全字符：id 是客户端给的，不能借它写到素材目录外面。
        """
        stem = _SAFE_NAME.sub("-", attempt_id)[:60].strip("-") or "answer"
        owner = self.owner()
        scope = f"{owner[:8]}-" if owner else ""
        relative = (
            f"answers/{scope}{stem}-{hashlib.sha1(attempt_id.encode()).hexdigest()[:8]}.{suffix}"
        )
        target = self.assets / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        return relative

    def rubric(self, question_id: str) -> RubricRow | None:
        with contextlib.closing(self._connect()) as connection:
            row = connection.execute(
                "SELECT question_id, rubric, source, created_at FROM rubrics WHERE question_id = ?",
                (question_id,),
            ).fetchone()
        if row is None:
            return None
        return RubricRow(str(row[0]), as_object(_json(row[1])), str(row[2]), str(row[3]))

    def save_rubric(self, question_id: str, rubric: dict[str, Any], source: str) -> RubricRow:
        now = _now()
        with contextlib.closing(self._connect()) as connection, connection:
            connection.execute(
                "INSERT INTO rubrics (question_id, rubric, source, created_at)"
                " VALUES (?, ?, ?, ?) ON CONFLICT (question_id) DO UPDATE SET"
                " rubric = excluded.rubric, source = excluded.source,"
                " created_at = excluded.created_at",
                (question_id, json.dumps(rubric, ensure_ascii=False), source, now),
            )
        return RubricRow(question_id, rubric, source, now)

    # ---- 素材 ----

    def resolve_asset(self, relative: str) -> Path | None:
        """素材的相对路径 → 磁盘路径；越界、绝对路径、不存在都返回 None。"""
        if not relative or relative.startswith(("/", "\\")):
            return None
        if any(part in ("..", "") for part in Path(relative).parts):
            return None
        root = self.assets.resolve()
        try:
            target = (root / relative).resolve(strict=True)
        except (OSError, RuntimeError):
            return None
        if not target.is_relative_to(root) or not target.is_file():
            return None
        return target

    # ---- 语义检索 ----

    def embedding_candidates(
        self, *, model: str, subject: str | None = None, after: str = "", limit: int = 32
    ) -> list[tuple[PublicQuestion, str | None, str | None]]:
        """按 id 顺序取一批非作废的题，连同所在大题的材料。

        第三项是这一模型下已存的文本指纹，和当前的算出来不一样就要重嵌。
        """
        clause, params = _filters(subject=subject)
        with contextlib.closing(self._connect()) as connection:
            rows = connection.execute(
                f"SELECT {_PUBLIC_COLUMNS}, s.material,"
                " CASE WHEN e.model = ? THEN e.text_hash END"
                " FROM questions q JOIN papers p ON p.id = q.paper_id"
                " JOIN sections s ON s.id = q.section_id"
                " LEFT JOIN question_embeddings e ON e.question_id = q.id"
                f" WHERE {clause} AND q.id > ? ORDER BY q.id LIMIT ?",
                [model, *params, after, limit],
            ).fetchall()
        count = _PUBLIC_FIELD_COUNT
        return [(_public(row[:count]), row[count], row[count + 1]) for row in rows]

    def save_embeddings(self, rows: Sequence[tuple[str, str, str, int, bytes, str]]) -> None:
        """`rows` 是 (题目 id, 模型, 文本指纹, 维度, 向量, 时间)。"""
        with contextlib.closing(self._connect()) as connection, connection:
            connection.executemany(
                "INSERT INTO question_embeddings (question_id, model, text_hash, dim, vector,"
                " created_at) VALUES (?, ?, ?, ?, ?, ?)"
                " ON CONFLICT (question_id) DO UPDATE SET model = excluded.model,"
                " text_hash = excluded.text_hash, dim = excluded.dim,"
                " vector = excluded.vector, created_at = excluded.created_at",
                list(rows),
            )

    def embedding_counts(self, *, model: str, subject: str | None = None) -> tuple[int, int]:
        """(非作废题数, 这个模型下已嵌入的题数)。"""
        clause, params = _filters(subject=subject)
        source = f" FROM questions q JOIN papers p ON p.id = q.paper_id WHERE {clause}"
        with contextlib.closing(self._connect()) as connection:
            questions = connection.execute(f"SELECT COUNT(*){source}", params).fetchone()
            embedded = connection.execute(
                "SELECT COUNT(*)"
                f" FROM questions q JOIN papers p ON p.id = q.paper_id"
                " JOIN question_embeddings e ON e.question_id = q.id"
                f" WHERE {clause} AND e.model = ?",
                [*params, model],
            ).fetchone()
        return (
            int(questions[0]) if questions else 0,
            int(embedded[0]) if embedded else 0,
        )

    def embedding_indexed_at(self, *, model: str) -> str | None:
        """这个模型最后一次写入向量的时间（ISO 文本），还没有建过就是 None。

        只查一行时间，不读向量：配置页每次打开都要问一次，别把整张表搬进内存。
        """
        with contextlib.closing(self._connect()) as connection:
            row = connection.execute(
                "SELECT MAX(created_at) FROM question_embeddings WHERE model = ?", [model]
            ).fetchone()
        return str(row[0]) if row and row[0] else None

    def embedding_vectors(
        self, *, model: str, subject: str | None = None
    ) -> list[tuple[str, bytes]]:
        clause, params = _filters(subject=subject)
        with contextlib.closing(self._connect()) as connection:
            rows = connection.execute(
                "SELECT e.question_id, e.vector"
                " FROM questions q JOIN papers p ON p.id = q.paper_id"
                " JOIN question_embeddings e ON e.question_id = q.id"
                f" WHERE {clause} AND e.model = ?",
                [*params, model],
            ).fetchall()
        return [(str(row[0]), bytes(row[1])) for row in rows]

    def search_keywords(
        self, query: str, *, subject: str | None = None, limit: int = 50
    ) -> list[Question]:
        """题干、选项、考点里的关键词匹配，新的卷子在前。"""
        clause, params = _filters(subject=subject, query=query)
        with contextlib.closing(self._connect()) as connection:
            rows = connection.execute(
                f"SELECT {_FULL_COLUMNS} FROM questions q JOIN papers p ON p.id = q.paper_id"
                f" WHERE {clause} ORDER BY p.year DESC, p.subject, q.number LIMIT ?",
                [*params, limit],
            ).fetchall()
        return [_question(row) for row in rows]

    def find_by_ids(self, question_ids: Sequence[str]) -> dict[str, Question]:
        """按 id 一次取多道题（带答案），给语义检索按向量选出的一批用。"""
        if not question_ids:
            return {}
        marks = ", ".join("?" * len(question_ids))
        with contextlib.closing(self._connect()) as connection:
            rows = connection.execute(
                f"SELECT {_FULL_COLUMNS} FROM questions q JOIN papers p ON p.id = q.paper_id"
                f" WHERE q.id IN ({marks}) AND q.retired = 0",
                list(question_ids),
            ).fetchall()
        return {question.id: question for question in map(_question, rows)}


def _revision_value(field: str, value: object) -> str:
    """把要写进 questions 的值统一成字符串，和读出来的老值比，避免把没变的也记成修订。"""
    if field == "retired":
        return str(int(bool(value)))
    if field == "answer":
        if isinstance(value, str):
            try:
                value = json.loads(value)
            except ValueError:
                return value
        return json.dumps(value, ensure_ascii=False, sort_keys=True)
    return str(value or "")


def _coverage(rows: list[tuple[Any, ...]]) -> tuple[SubjectCoverage, ...]:
    years: dict[str, list[int]] = {}
    totals: dict[str, int] = {}
    for subject, year, questions in rows:
        key = str(subject)
        years.setdefault(key, []).append(int(year))
        totals[key] = totals.get(key, 0) + int(questions)
    return tuple(
        SubjectCoverage(subject=key, years=tuple(sorted(value)), questions=totals[key])
        for key, value in sorted(years.items())
    )


def _normalize_answer(value: str | dict[str, Any], question: Question) -> dict[str, Any]:
    """把校对页面填的答案（字母或一段话）整理成入库的形状。"""
    if isinstance(value, str):
        text = value.strip()
        if not text:
            raise ValueError("答案不能为空")
        if is_choice(question.kind):
            return {"choices": parse_choice_letters(text, len(question.options))}
        return {"text": text}
    if "choices" in value:
        if not is_choice(question.kind):
            raise ValueError("文本题的答案不能是一组选项下标")
        raw = as_list(value["choices"])
        if not raw:
            raise ValueError("choices 必须是非空的下标数组")
        indices: list[int] = []
        for item in raw:
            index = as_int(item)
            if index is None:
                raise ValueError("choices 里只能放整数下标")
            if not 0 <= index < len(question.options):
                raise ValueError(f"选项下标越界：{index}")
            if index not in indices:
                indices.append(index)
        return {"choices": sorted(indices)}
    if "text" in value:
        text = as_str(value["text"])
        if not text.strip():
            raise ValueError("答案不能为空")
        if is_choice(question.kind):
            raise ValueError("选择题的答案必须是一组选项下标")
        return {"text": text}
    raise ValueError("answer 里要么有 choices，要么有 text")
