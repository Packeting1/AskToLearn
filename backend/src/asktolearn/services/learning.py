"""学习存储：知识点掌握度（Leitner 间隔复习）和学生画像。

和长期记忆共用开关与 SQLite 文件（`memory_enabled` / `memory_path`），表不同。
连接的打开方式见 `services/database.py`。

读写失败（磁盘满、文件被占用）直接抛 `sqlite3.Error` / `OSError`：这里不吞，
由调用方决定降级方式（注入提示词时丢掉，写入时告诉模型"这次没记上"）。
"""

import contextlib
import re
import unicodedata
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from asktolearn.services.database import Database

# 下标是盒子编号：0 是还没站稳（新知识点答对但很慢），1~6 逐级拉长间隔。
INTERVAL_DAYS = (0, 1, 2, 4, 7, 15, 30)
MAX_BOX = len(INTERVAL_DAYS) - 1
# 答对但超过这个耗时算"不稳"，盒子不升。
SLOW_MS = 90_000
MAX_CONCEPT_CHARS = 30
MAX_PROFILE_CHARS = 200
MAX_QUIZ_RESULTS = 2000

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
    box INTEGER NOT NULL,
    last_at TEXT NOT NULL,
    due_at TEXT NOT NULL
);
-- 作答记录只用来保证幂等，也保留着被删掉的知识点的记录：删了的知识点不会因为历史重发而复活。
CREATE TABLE IF NOT EXISTS quiz_results (
    tool_call_id TEXT PRIMARY KEY,
    concept TEXT NOT NULL,
    correct INTEGER NOT NULL,
    elapsed_ms INTEGER,
    at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS profile (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"""

_CONCEPT_COLUMNS = "name, display, attempts, correct, streak, box, last_at, due_at"


@dataclass(frozen=True)
class Concept:
    name: str  # 规范化后的名字，主键
    display: str  # 第一次见到时的写法
    attempts: int
    correct: int
    streak: int  # 连续答对数；0 说明最近一次答错
    box: int
    last_at: str  # UTC ISO 时间，同一格式所以可以直接按字符串比较
    due_at: str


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


class LearningStore:
    def __init__(self, path: Path) -> None:
        self._db = Database(path, _SCHEMA)

    # ---- 掌握度 ----

    def record_quiz(
        self,
        tool_call_id: str,
        concept: str,
        correct: bool,
        elapsed_ms: int | None = None,
        at: datetime | None = None,
    ) -> bool:
        """记一次作答并更新知识点；这个 `tool_call_id` 已经记过就什么都不改，返回 False。

        整段历史每轮都会重发，所以幂等靠主键冲突，不靠先查后写。跳过的题不要调用这里。
        """
        display = " ".join(concept.split())
        name = normalize_concept(concept)
        if not name:
            raise ValueError("知识点名不能为空")
        if len(display) > MAX_CONCEPT_CHARS:
            raise ValueError(f"知识点名最多 {MAX_CONCEPT_CHARS} 个字")
        moment = at or datetime.now(UTC)
        with contextlib.closing(self._db.connect()) as connection, connection:
            # 先写后读：INSERT 先拿到写锁，后面读到的概念行不会被别的线程改掉。
            inserted = connection.execute(
                "INSERT INTO quiz_results (tool_call_id, concept, correct, elapsed_ms, at)"
                " VALUES (?, ?, ?, ?, ?) ON CONFLICT (tool_call_id) DO NOTHING",
                (tool_call_id, name, correct, elapsed_ms, _iso(moment)),
            ).rowcount
            if not inserted:
                return False
            connection.execute(
                "DELETE FROM quiz_results WHERE rowid NOT IN"
                " (SELECT rowid FROM quiz_results ORDER BY rowid DESC LIMIT ?)",
                (MAX_QUIZ_RESULTS,),
            )
            row = connection.execute(
                "SELECT attempts, correct, streak, box FROM concepts WHERE name = ?", (name,)
            ).fetchone()
            attempts, right, streak, box = row or (0, 0, 0, 0)
            attempts += 1
            if correct:
                right += 1
                streak += 1
                if elapsed_ms is None or elapsed_ms <= SLOW_MS:
                    box = min(box + 1, MAX_BOX)
            else:
                streak = 0
                box = 1
            connection.execute(
                f"INSERT INTO concepts ({_CONCEPT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
                " ON CONFLICT (name) DO UPDATE SET attempts = excluded.attempts,"
                " correct = excluded.correct, streak = excluded.streak, box = excluded.box,"
                " last_at = excluded.last_at, due_at = excluded.due_at",
                (
                    name,
                    display,
                    attempts,
                    right,
                    streak,
                    box,
                    _iso(moment),
                    _iso(moment + timedelta(days=INTERVAL_DAYS[box])),
                ),
            )
        return True

    def _concepts(self, where: str, order: str, params: tuple[object, ...]) -> list[Concept]:
        with contextlib.closing(self._db.connect()) as connection:
            rows = connection.execute(
                f"SELECT {_CONCEPT_COLUMNS} FROM concepts WHERE {where} ORDER BY {order} LIMIT ?",
                params,
            ).fetchall()
        return [Concept(*row) for row in rows]

    def due(self, limit: int, now: datetime | None = None) -> list[Concept]:
        """该复习的知识点，到期最久的在前。"""
        return self._concepts(
            "due_at <= ?", "due_at, name", (_iso(now or datetime.now(UTC)), limit)
        )

    def weak(self, limit: int) -> list[Concept]:
        """作答不少而正确率低的，或者最近一次刚答错的；正确率低的在前。"""
        return self._concepts(
            "(attempts >= 2 AND correct * 1.0 / attempts < 0.6) OR streak = 0",
            "correct * 1.0 / attempts, last_at DESC, name",
            (limit,),
        )

    def recent(self, limit: int) -> list[Concept]:
        return self._concepts("1", "last_at DESC, name", (limit,))

    def stats(self) -> LearningStats:
        with contextlib.closing(self._db.connect()) as connection:
            row = connection.execute(
                "SELECT COALESCE(SUM(attempts), 0), COALESCE(SUM(correct), 0), COUNT(*)"
                " FROM concepts"
            ).fetchone()
        return LearningStats(*row)

    def delete_concept(self, name: str) -> bool:
        with contextlib.closing(self._db.connect()) as connection, connection:
            return (
                connection.execute(
                    "DELETE FROM concepts WHERE name = ?", (normalize_concept(name),)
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
