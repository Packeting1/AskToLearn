"""调查问卷：基本情况 + 各科自评。

题目按节存（`survey_sections`），答案按题目 id 存（`survey_answers`），和记忆、学习存储共用
同一个 SQLite 文件和开关。带 `profile_key` 的题答完就写进画像，所以问卷和"AI 了解到的你"
是一套数据，不是两份。

题目和答案都要校验：题目来自静态大纲或模型，答案来自前端，任何一条不合格就整批退回。
"""

import contextlib
import json
import re
import unicodedata
from dataclasses import dataclass
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any, Literal, cast

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from asktolearn.services import survey_catalog
from asktolearn.services.database import Database
from asktolearn.services.learning import MAX_PROFILE_CHARS, PROFILE_KEYS

QuestionKind = Literal["single", "multi", "scale", "text", "date"]
SectionKind = Literal["basics", "foundation", "subject"]
Source = Literal["static", "ai"]
Status = Literal["none", "partial", "done"]

BASICS_SECTION_ID = "basics"
# 答完这两题就算填完基本情况（其它项可以以后在个人资料里补）。
REQUIRED_BASICS = ("basics-goal", "basics-subjects")

MIN_SCALE_QUESTIONS = 8
MAX_SCALE_QUESTIONS = 15
MAX_EXTRA_QUESTIONS = 3
MAX_OPTIONS = 6
MAX_OPTION_CHARS = 40
MAX_QUESTION_CHARS = 120
MAX_TEXT_ANSWER_CHARS = 200

_ANSWER_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
_ID_CHARS = re.compile(r"[\w-]+")


class Question(BaseModel):
    """一道题。`scale` 的 0–4 分含义见 `survey_catalog.SCALE_LABELS`。"""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=survey_catalog.MAX_ID_CHARS)
    text: str = Field(min_length=1, max_length=MAX_QUESTION_CHARS)
    kind: QuestionKind
    options: list[str] | None = None
    hint: str | None = Field(default=None, max_length=MAX_QUESTION_CHARS)
    profile_key: str | None = None
    topic: str | None = Field(default=None, max_length=30)

    @field_validator("id")
    @classmethod
    def _simple_id(cls, value: str) -> str:
        if not _ID_CHARS.fullmatch(value):
            raise ValueError("题目 id 只能用字母、数字、下划线和连字符")
        return value

    @field_validator("options")
    @classmethod
    def _plain_options(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        options = [" ".join(item.split()) for item in value]
        if any(not item or len(item) > MAX_OPTION_CHARS for item in options):
            raise ValueError(f"每个选项 1–{MAX_OPTION_CHARS} 个字")
        return options

    @model_validator(mode="after")
    def _matches_its_kind(self) -> "Question":
        if self.kind in ("single", "multi"):
            if self.options is None or not 2 <= len(self.options) <= MAX_OPTIONS:
                raise ValueError(f"选择题要有 2–{MAX_OPTIONS} 个选项")
        elif self.options is not None:
            raise ValueError("只有选择题才有选项")
        if self.kind == "scale" and not self.topic:
            raise ValueError("scale 题要写 topic")
        if self.profile_key is not None and self.profile_key not in PROFILE_KEYS:
            raise ValueError(f"没有这一项画像：{self.profile_key}")
        return self

    @property
    def choices(self) -> list[str]:
        return self.options or []


@dataclass(frozen=True)
class Section:
    id: str  # basics 或科目前缀
    title: str
    kind: SectionKind
    subject: str | None
    source: Source
    questions: tuple[Question, ...]


def _spec(subject: str) -> tuple[str, str, str]:
    spec = survey_catalog.SPECS.get(subject)
    if spec is None:
        raise ValueError(f"没有这一科：{subject}")
    return spec


def basics_section() -> Section:
    return Section(
        BASICS_SECTION_ID,
        survey_catalog.BASICS_TITLE,
        "basics",
        None,
        "static",
        tuple(Question.model_validate(item) for item in survey_catalog.BASICS),
    )


def build_section(subject: str, questions: list[Question], source: Source) -> Section:
    """按科目的规格组装一节并校验题量、id；不合格抛 `ValueError`。"""
    title, kind, prefix = _spec(subject)
    scale = [question for question in questions if question.kind == "scale"]
    if not MIN_SCALE_QUESTIONS <= len(scale) <= MAX_SCALE_QUESTIONS:
        raise ValueError(
            f"自评题要 {MIN_SCALE_QUESTIONS}–{MAX_SCALE_QUESTIONS} 道，实际 {len(scale)} 道"
        )
    if len(questions) - len(scale) > MAX_EXTRA_QUESTIONS:
        raise ValueError(f"补充题最多 {MAX_EXTRA_QUESTIONS} 道")
    ids = [question.id for question in questions]
    if len(set(ids)) != len(ids):
        raise ValueError("题目 id 有重复")
    if any(not question.id.startswith(f"{prefix}-") for question in questions):
        raise ValueError(f"题目 id 要以 {prefix}- 开头")
    return Section(prefix, title, cast(SectionKind, kind), subject, source, tuple(questions))


def static_section(subject: str) -> Section:
    """静态大纲里这一科的题目（AI 生成不可用时的兜底，也是首次生成的第一份）。"""
    _, _, prefix = _spec(subject)
    questions = [
        Question(
            id=survey_catalog.question_id(prefix, topic),
            text=f"「{topic}」你掌握到什么程度？",
            kind="scale",
            hint=survey_catalog.SCALE_HINT,
            topic=topic,
        )
        for topic in survey_catalog.CHAPTERS[subject]
    ]
    return build_section(subject, questions, "static")


def _is_index(value: object, size: int) -> bool:
    # bool 是 int 的子类，True 不该被当成选项下标 1。
    return isinstance(value, int) and not isinstance(value, bool) and 0 <= value < size


def normalize_answer(question: Question, value: object) -> object | None:
    """把前端发来的一个答案校验成要存的值；`None` 表示清除这一题。不合格抛 `ValueError`。"""
    if value is None:
        return None
    if question.kind == "scale":
        if not _is_index(value, len(survey_catalog.SCALE_LABELS)):
            raise ValueError(f"「{question.text}」要打 0–4 分")
        return value
    if question.kind == "single":
        if not _is_index(value, len(question.choices)):
            raise ValueError(f"「{question.text}」的选项不在范围内")
        return value
    if question.kind == "multi":
        if not isinstance(value, list):
            raise ValueError(f"「{question.text}」要选若干项，下标在范围内")
        items = cast("list[object]", value)
        if any(not _is_index(item, len(question.choices)) for item in items):
            raise ValueError(f"「{question.text}」要选若干项，下标在范围内")
        # 去重并保持顺序；一个都没选等于没答
        return [cast(int, item) for item in dict.fromkeys(items)] or None
    if question.kind == "date":
        if not isinstance(value, str) or not _ANSWER_DATE.fullmatch(value):
            raise ValueError(f"「{question.text}」要写 YYYY-MM-DD")
        try:
            date.fromisoformat(value)
        except ValueError as error:
            raise ValueError(f"「{question.text}」不是有效的日期") from error
        return value
    if not isinstance(value, str):
        raise ValueError(f"「{question.text}」要填一段文字")
    text = unicodedata.normalize("NFKC", value).strip()
    if len(text) > MAX_TEXT_ANSWER_CHARS:
        raise ValueError(f"「{question.text}」最多 {MAX_TEXT_ANSWER_CHARS} 字")
    return text or None


def profile_value(question: Question, value: object) -> str | None:
    """把答案变成画像里的一段文字；选择题取选项文字，清除时返回 None。"""
    if value is None:
        return None
    if question.kind in ("single", "multi"):
        indexes = cast("list[int]", value) if question.kind == "multi" else [cast(int, value)]
        # 多选的选项文字拼起来可能超过画像的长度上限，按上限截断而不是让写入失败。
        return "、".join(question.choices[index] for index in indexes)[:MAX_PROFILE_CHARS] or None
    return str(value)


def survey_status(answers: dict[str, Any]) -> Status:
    if not answers:
        return "none"
    return "done" if all(qid in answers for qid in REQUIRED_BASICS) else "partial"


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _questions(text: str) -> list[Question]:
    try:
        raw: object = json.loads(text)
    except ValueError:
        return []
    if not isinstance(raw, list):
        return []
    items = cast("list[object]", raw)
    return [
        Question.model_validate(item)
        for item in items
        if isinstance(item, dict)  # 库里的形状是我们自己写的，坏数据跳过而不是整节丢掉
    ]


def _envelope(questions: tuple[Question, ...]) -> str:
    return json.dumps(
        [question.model_dump(exclude_none=True) for question in questions], ensure_ascii=False
    )


_SCHEMA = """
CREATE TABLE IF NOT EXISTS survey_sections (
    id TEXT PRIMARY KEY,
    subject TEXT,
    title TEXT NOT NULL,
    kind TEXT NOT NULL,
    questions TEXT NOT NULL,
    source TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS survey_answers (
    qid TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"""


class SurveyStore:
    def __init__(self, path: Path) -> None:
        self._db = Database(path, _SCHEMA)

    def sections(self) -> list[Section]:
        """生出来过的分科细问，按创建顺序。基本情况是静态的，不在这里。"""
        with contextlib.closing(self._db.connect()) as connection:
            rows = connection.execute(
                "SELECT id, subject, title, kind, questions, source FROM survey_sections"
                " ORDER BY rowid"
            ).fetchall()
        return [
            Section(
                id,
                title,
                cast(SectionKind, kind),
                subject,
                cast(Source, source),
                tuple(_questions(questions)),
            )
            for id, subject, title, kind, questions, source in rows
        ]

    def section(self, section_id: str) -> Section | None:
        with contextlib.closing(self._db.connect()) as connection:
            row = connection.execute(
                "SELECT id, subject, title, kind, questions, source FROM survey_sections"
                " WHERE id = ?",
                (section_id,),
            ).fetchone()
        if row is None:
            return None
        id, subject, title, kind, questions, source = row
        return Section(
            id,
            title,
            cast(SectionKind, kind),
            subject,
            cast(Source, source),
            tuple(_questions(questions)),
        )

    def save_section(self, section: Section) -> Section:
        """写入或替换一节；替换时只留 id 对得上的旧答案。"""
        with contextlib.closing(self._db.connect()) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            old = connection.execute(
                "SELECT questions FROM survey_sections WHERE id = ?", (section.id,)
            ).fetchone()
            connection.execute(
                "INSERT INTO survey_sections (id, subject, title, kind, questions, source,"
                " created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
                " ON CONFLICT (id) DO UPDATE SET subject = excluded.subject,"
                " title = excluded.title, kind = excluded.kind, questions = excluded.questions,"
                " source = excluded.source",
                (
                    section.id,
                    section.subject,
                    section.title,
                    section.kind,
                    _envelope(section.questions),
                    section.source,
                    _now(),
                ),
            )
            if old is not None:
                keep = {question.id for question in section.questions}
                stale = [q.id for q in _questions(old[0]) if q.id not in keep]
                connection.executemany(
                    "DELETE FROM survey_answers WHERE qid = ?", [(qid,) for qid in stale]
                )
        return section

    def answers(self) -> dict[str, Any]:
        with contextlib.closing(self._db.connect()) as connection:
            rows = connection.execute("SELECT qid, value FROM survey_answers").fetchall()
        return {qid: json.loads(value) for qid, value in rows}

    def answered_at(self) -> str | None:
        with contextlib.closing(self._db.connect()) as connection:
            (latest,) = connection.execute("SELECT MAX(updated_at) FROM survey_answers").fetchone()
        return latest

    def set_answers(self, values: dict[str, Any]) -> None:
        """整批写入（`None` 删除）；在一个事务里，调用方要先把所有答案校验完。"""
        updated_at = _now()
        with contextlib.closing(self._db.connect()) as connection, connection:
            for qid, value in values.items():
                if value is None:
                    connection.execute("DELETE FROM survey_answers WHERE qid = ?", (qid,))
                    continue
                connection.execute(
                    "INSERT INTO survey_answers (qid, value, updated_at) VALUES (?, ?, ?)"
                    " ON CONFLICT (qid) DO UPDATE SET value = excluded.value,"
                    " updated_at = excluded.updated_at",
                    (qid, json.dumps(value, ensure_ascii=False), updated_at),
                )

    def delete_answers(self, qids: list[str]) -> None:
        with contextlib.closing(self._db.connect()) as connection, connection:
            connection.executemany(
                "DELETE FROM survey_answers WHERE qid = ?", [(qid,) for qid in qids]
            )

    def clear(self) -> None:
        """清空答案和生出来的分科细问；基本情况题和画像不动。"""
        with contextlib.closing(self._db.connect()) as connection, connection:
            connection.execute("DELETE FROM survey_answers")
            connection.execute("DELETE FROM survey_sections")


SURVEY_HEADING = "学生自评（未经做题验证，以做题记录为准）："
# 这一项每轮都进提示词，别挤掉题目本身。
MAX_SURVEY_CHARS = 600


def _fit(heading: str, lines: list[str], limit: int) -> str:
    text = heading
    for line in lines:
        candidate = f"{text}\n{line}"
        if len(candidate) <= limit:
            text = candidate
            continue
        # 放不下了：能再塞一段就截断这一段，塞不下就砍掉末尾几个字，都要留个省略号，
        # 让模型知道自评没列全。
        room = limit - len(text) - 2
        text = f"{text}\n{line[:room]}…" if room >= 20 else text[: limit - 1].rstrip() + "…"
        break
    return text


def build_survey_instructions(store: SurveyStore) -> str | None:
    """把学生自己打的分拼成一小段提示；没有任何自评时返回 None。

    每科按 0–4 分从低到高排，"没学过 / 学过没掌握"在前，模型先看到的就是最该补的。
    读库失败会抛异常，调用方要当作"这次没有自评"处理。
    """
    answers = store.answers()
    order = {subject: index for index, subject in enumerate(survey_catalog.SUBJECTS)}
    sections = sorted(store.sections(), key=lambda s: order.get(s.subject or "", len(order)))
    lines: list[str] = []
    for section in sections:
        rated: list[tuple[int, str]] = []
        for question in section.questions:
            value = answers.get(question.id)
            if (
                question.kind != "scale"
                or question.topic is None
                or not _is_index(value, len(survey_catalog.SCALE_LABELS))
            ):
                continue
            score = cast(int, value)
            rated.append((score, f"{question.topic} {survey_catalog.SCALE_LABELS[score]}"))
        if rated:
            rated.sort(key=lambda item: item[0])
            lines.append(f"{section.subject}：" + "、".join(text for _, text in rated))
    if not lines:
        return None
    return _fit(SURVEY_HEADING, lines, MAX_SURVEY_CHARS)
