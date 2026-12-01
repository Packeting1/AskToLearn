"""长对话压缩用的摘要存储：每个对话一行，记着摘要覆盖到哪一条、那一段的指纹。

这只是缓存：读写失败（磁盘满、文件被占用）都当成没有，压缩照常进行，只是下一次要重新总结。
"""

import contextlib
import logging
import sqlite3
import time
from dataclasses import dataclass
from pathlib import Path

from asktolearn.services.database import Database

logger = logging.getLogger(__name__)

_SCHEMA = """
CREATE TABLE IF NOT EXISTS summaries (
    chat_id TEXT PRIMARY KEY,
    covered INTEGER NOT NULL,
    fingerprint TEXT NOT NULL,
    text TEXT NOT NULL,
    updated_at REAL NOT NULL
)
"""

# 对话 id 由客户端给出，用户删了对话后这里不会知道，所以靠过期和总行数兜底。
DEFAULT_TTL_SECONDS = 30 * 24 * 3600
DEFAULT_MAX_ROWS = 1000


@dataclass(frozen=True)
class StoredSummary:
    covered: int  # 摘要覆盖了对话开头的多少条消息
    fingerprint: str  # 这 covered 条消息的指纹，对不上就说明历史被改过
    text: str


class SummaryStore:
    def __init__(
        self,
        path: Path,
        *,
        ttl_seconds: float = DEFAULT_TTL_SECONDS,
        max_rows: int = DEFAULT_MAX_ROWS,
    ) -> None:
        self._db = Database(path, _SCHEMA)
        self._ttl_seconds = ttl_seconds
        self._max_rows = max_rows

    def get(self, chat_id: str) -> StoredSummary | None:
        try:
            with contextlib.closing(self._db.connect()) as connection:
                row = connection.execute(
                    "SELECT covered, fingerprint, text FROM summaries WHERE chat_id = ?",
                    (chat_id,),
                ).fetchone()
        except (sqlite3.Error, OSError):
            logger.warning("读取摘要失败，当作没有", exc_info=True)
            return None
        return None if row is None else StoredSummary(*row)

    def put(self, chat_id: str, summary: StoredSummary) -> None:
        now = time.time()
        try:
            with contextlib.closing(self._db.connect()) as connection, connection:
                connection.execute(
                    "INSERT INTO summaries (chat_id, covered, fingerprint, text, updated_at)"
                    " VALUES (?, ?, ?, ?, ?)"
                    " ON CONFLICT (chat_id) DO UPDATE SET covered = excluded.covered,"
                    " fingerprint = excluded.fingerprint, text = excluded.text,"
                    " updated_at = excluded.updated_at",
                    (chat_id, summary.covered, summary.fingerprint, summary.text, now),
                )
                connection.execute(
                    "DELETE FROM summaries WHERE updated_at < ?", (now - self._ttl_seconds,)
                )
                connection.execute(
                    "DELETE FROM summaries WHERE chat_id NOT IN"
                    " (SELECT chat_id FROM summaries ORDER BY updated_at DESC LIMIT ?)",
                    (self._max_rows,),
                )
        except (sqlite3.Error, OSError):
            logger.warning("保存摘要失败，下次会重新总结", exc_info=True)
