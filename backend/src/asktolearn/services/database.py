"""SQLite 文件的打开方式，记忆库、学习库和摘要库共用。"""

import sqlite3
from collections.abc import Callable
from pathlib import Path


class Database:
    """每个操作自己开一个连接、用完就关；建表只在第一次用到时做一次。

    配置页保存会重建 `Services`，同时存在多个实例指向同一个文件是正常的；
    共享连接反而会在多个实例、多个线程之间互相干扰。
    """

    def __init__(
        self,
        path: Path,
        schema: str,
        migrate: Callable[[sqlite3.Connection], None] | None = None,
    ) -> None:
        """`migrate` 在建表之后跑，给老库补列；可能同时被多个实例执行，要能重复执行。"""
        self.path = path
        self._schema = schema
        self._migrate = migrate
        self._ready = False

    def connect(self) -> sqlite3.Connection:
        # 文件被删掉后要重新建表，所以文件不存在时不信 _ready。
        needs_schema = not self._ready or not self.path.exists()
        # 目录不存在时（首次启动）先建出来；SQLite 自己不会建目录。
        self.path.parent.mkdir(parents=True, exist_ok=True)
        # 同时有新旧两个实例在写同一个文件，等锁比直接报 database is locked 好。
        connection = sqlite3.connect(self.path, timeout=5.0)
        if needs_schema:
            try:
                connection.executescript(self._schema)
                if self._migrate is not None:
                    self._migrate(connection)
            except sqlite3.Error:
                connection.close()
                raise
            self._ready = True
        return connection
