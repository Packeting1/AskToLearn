"""学生画像：`profile` 表里的固定几项，以及按考试日期算的倒计时。

键是固定的（`PROFILE_KEYS`），值限 200 字，空值即清除。画像随时可以被学生或模型覆盖，
所以这里只有整项写入和整项清除，没有增量修改。
"""

import contextlib
import re
import unicodedata
from dataclasses import dataclass
from datetime import UTC, date, datetime

from asktolearn.services.database import Database
from asktolearn.services.learning_time import iso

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

MAX_PROFILE_CHARS = 200

SCHEMA = """
CREATE TABLE IF NOT EXISTS profile (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"""

_DATE = re.compile(r"(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})")


@dataclass(frozen=True)
class ProfileItem:
    key: str
    label: str
    value: str | None
    updated_at: str | None


def parse_date(text: str) -> date | None:
    """认 2026-12-26、2026/12/26、2026.12.26、2026年12月26日 这类写法，后面跟别的字也行。"""
    found = _DATE.search(unicodedata.normalize("NFKC", text))
    if found is None:
        return None
    try:
        return date(*map(int, found.groups()))
    except ValueError:  # 2026-02-30 这类不存在的日子
        return None


class ProfileStore:
    def __init__(self, db: Database) -> None:
        self._db = db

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
        updated_at = iso(datetime.now(UTC))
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
