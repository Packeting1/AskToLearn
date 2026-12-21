"""后台（`/admin`）登录凭证与短期会话。

后台账号密码只来自环境变量，不复用普通用户系统，也不落库；登录成功后发一个
随机令牌，令牌只在内存里保留过期时间，进程重启即失效。后台接口和普通用户接口
都从 `Authorization: Bearer <token>` 读取凭证。
"""

import hashlib
import secrets
import threading
import time
from dataclasses import dataclass

ADMIN_SESSION_SECONDS = 12 * 3600
# 管理员令牌签发一个伪用户身份给题库共享接口（report / review / assets / embeddings），
# 它不关联任何真实用户数据。
ADMIN_EMAIL = "__admin__"


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class AdminSession:
    token: str
    expires_in: int


class AdminAuth:
    def __init__(self, username: str | None, password: str | None) -> None:
        self._username = username
        self._password = password
        self._sessions: dict[str, float] = {}
        self._lock = threading.Lock()

    def configured(self) -> bool:
        return bool(self._username and self._password)

    def login(self, username: str, password: str) -> AdminSession | None:
        if not self.configured():
            return None
        assert self._username is not None and self._password is not None
        valid_user = secrets.compare_digest(username, self._username)
        valid_pass = secrets.compare_digest(password, self._password)
        if not (valid_user and valid_pass):
            return None
        token = secrets.token_urlsafe(32)
        now = time.monotonic()
        with self._lock:
            self._sessions = {key: end for key, end in self._sessions.items() if end > now}
            self._sessions[_token_hash(token)] = now + ADMIN_SESSION_SECONDS
        return AdminSession(token=token, expires_in=ADMIN_SESSION_SECONDS)

    def verify(self, token: str) -> bool:
        if not token:
            return False
        now = time.monotonic()
        with self._lock:
            expires_at = self._sessions.get(_token_hash(token))
            if expires_at is None:
                return False
            if expires_at <= now:
                self._sessions.pop(_token_hash(token), None)
                return False
            return True

    def logout(self, token: str) -> None:
        with self._lock:
            self._sessions.pop(_token_hash(token), None)
