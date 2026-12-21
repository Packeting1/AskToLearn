"""SQLite 文件的打开方式，记忆库、学习库和摘要库共用。"""

import sqlite3
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from asktolearn.services.user_context import current_user_key


@dataclass(frozen=True)
class ScopedPath:
    """每个用户一份的数据库文件：`<root>/users/<user_key>/<base.name>`。

    `root` 默认是 `base.parent`；调用方可以统一指到账号库所在目录，这样记忆库路径
    单独配置时用户数据也仍和账号放在一起。没有当前用户时退回 `base`，方便直接构造
    store 的单元测试和命令行继续用同一个路径。
    """

    base: Path
    root: Path | None = None

    def resolve(self) -> Path:
        key = current_user_key()
        if not key:
            return self.base
        root = self.root if self.root is not None else self.base.parent
        return root / "users" / key / self.base.name


PathSource = Path | ScopedPath


def resolve_path(path: PathSource) -> Path:
    return path.resolve() if isinstance(path, ScopedPath) else path


class Database:
    """每个操作自己开一个连接、用完就关；建表只在每个文件第一次用到时做一次。

    配置页保存会重建 `Services`，同时存在多个实例指向同一个文件是正常的；
    共享连接反而会在多个实例、多个线程之间互相干扰。
    """

    def __init__(
        self,
        path: PathSource,
        schema: str,
        migrate: Callable[[sqlite3.Connection], None] | None = None,
    ) -> None:
        """`migrate` 在建表之后跑，给老库补列；可能同时被多个实例执行，要能重复执行。"""
        self._source = path
        self._schema = schema
        self._migrate = migrate
        # 每个实际文件各自记一次：用户库是懒创建的，第二个用户换路径后还要再建表。
        self._ready: set[Path] = set()

    @property
    def path(self) -> Path:
        return resolve_path(self._source)

    def connect(self) -> sqlite3.Connection:
        path = resolve_path(self._source)
        # 文件被删掉后要重新建表，所以文件不存在时不信 _ready。
        needs_schema = path not in self._ready or not path.exists()
        # 目录不存在时（首次启动）先建出来；SQLite 自己不会建目录。
        path.parent.mkdir(parents=True, exist_ok=True)
        # 同时有新旧两个实例在写同一个文件，等锁比直接报 database is locked 好。
        connection = sqlite3.connect(path, timeout=5.0)
        if needs_schema:
            try:
                connection.executescript(self._schema)
                if self._migrate is not None:
                    self._migrate(connection)
            except sqlite3.Error:
                connection.close()
                raise
            self._ready.add(path.resolve())
        return connection
