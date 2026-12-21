"""用户账号、登录会话和图形验证码的本地存储。

账号主键是归一化（去空白 + 小写）后的邮箱；密码只存 PBKDF2-SHA256 加盐摘要。
头像只记文件名（`static/avatars/` 里的 PNG），由后端的 `/avatars/<文件名>` 提供，
数据库里不存图片内容，也不存客户端目录路径。
"""

import base64
import contextlib
import hashlib
import hmac
import re
import secrets
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from redis import Redis
from redis.exceptions import RedisError

from asktolearn.services.captcha import CAPTCHA_TTL_SECONDS
from asktolearn.services.database import Database

AVATAR_DIR = Path(__file__).resolve().parent.parent / "static" / "avatars"
MAX_EMAIL_CHARS = 254
MAX_NICKNAME_CHARS = 24
MIN_PASSWORD_CHARS = 8
MAX_PASSWORD_CHARS = 128
SESSION_DAYS = 30
_CAPTCHA_KEY = "asktolearn:captcha:"
_SESSION_KEY = "asktolearn:session:"

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_PBKDF2_ITERATIONS = 240_000

_SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    email TEXT PRIMARY KEY,
    password_hash TEXT NOT NULL,
    nickname TEXT NOT NULL,
    avatar TEXT NOT NULL,
    created_at TEXT NOT NULL
);
"""

DEFAULT_REDIS_URL = "redis://127.0.0.1:6379/0"


class UserError(Exception):
    """可以直接展示给用户的注册 / 登录错误。"""


class EmailTaken(UserError):
    """邮箱已经被注册。"""


class AuthUnavailable(Exception):
    """Redis（配置了的话）暂时连不上。"""


@dataclass(frozen=True)
class User:
    email: str
    nickname: str
    avatar: str
    created_at: str


@dataclass(frozen=True)
class Session:
    token: str
    user: User


def available_avatars() -> list[str]:
    """后端自带的头像文件名（排序稳定，前端按这个顺序展示选择器）。"""
    if not AVATAR_DIR.is_dir():
        return []
    return sorted(
        path.name
        for path in AVATAR_DIR.iterdir()
        if path.is_file() and path.suffix.lower() == ".png"
    )


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def normalize_email(email: str) -> str:
    normalized = email.strip().lower()
    if not normalized:
        raise UserError("请填写邮箱")
    if len(normalized) > MAX_EMAIL_CHARS or not _EMAIL_RE.fullmatch(normalized):
        raise UserError("邮箱格式不对")
    return normalized


def validate_password(password: str) -> str:
    if len(password) < MIN_PASSWORD_CHARS:
        raise UserError(f"密码至少 {MIN_PASSWORD_CHARS} 位")
    if len(password) > MAX_PASSWORD_CHARS:
        raise UserError(f"密码最多 {MAX_PASSWORD_CHARS} 位")
    if not password.strip():
        raise UserError("密码不能全是空白")
    return password


def validate_nickname(nickname: str) -> str:
    normalized = " ".join(nickname.split())
    if not normalized:
        raise UserError("请填写昵称")
    if len(normalized) > MAX_NICKNAME_CHARS:
        raise UserError(f"昵称最多 {MAX_NICKNAME_CHARS} 个字")
    return normalized


def _hash_password(password: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, _PBKDF2_ITERATIONS)
    return "pbkdf2_sha256${}${}${}".format(
        _PBKDF2_ITERATIONS,
        base64.b64encode(salt).decode("ascii"),
        base64.b64encode(digest).decode("ascii"),
    )


def _verify_password(password: str, stored: str) -> bool:
    try:
        algorithm, iterations, salt_b64, digest_b64 = stored.split("$")
        if algorithm != "pbkdf2_sha256":
            return False
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(digest_b64)
        actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, int(iterations))
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


class UserStore:
    def __init__(
        self,
        path: Path,
        *,
        redis_url: str = DEFAULT_REDIS_URL,
        redis_client: Redis | None = None,
    ) -> None:
        self._db = Database(path, _SCHEMA)
        # 验证码和登录会话必须存 Redis（带过期时间）；账号本身和密码摘要落 SQLite。
        # redis-py 的同步类型桩在 kwargs 上标注不全。
        self._redis = redis_client or Redis.from_url(  # pyright: ignore[reportUnknownMemberType]
            redis_url,
            decode_responses=True,
            protocol=2,
            socket_connect_timeout=2.0,
            socket_timeout=2.0,
        )

    # ---- 验证码 ----

    def add_captcha(self, answer: str) -> tuple[str, int]:
        captcha_id = secrets.token_urlsafe(18)
        try:
            self._redis.setex(
                f"{_CAPTCHA_KEY}{captcha_id}", CAPTCHA_TTL_SECONDS, answer.upper()
            )
        except RedisError as error:
            raise AuthUnavailable("验证码服务暂时不可用") from error
        return captcha_id, CAPTCHA_TTL_SECONDS

    def check_captcha(self, captcha_id: str, code: str) -> bool:
        answer = code.strip().upper()
        key = f"{_CAPTCHA_KEY}{captcha_id}"
        try:
            # GETDEL：读取和作废在一个原子操作里，同一张验证码不能被并发复用。
            stored = self._redis.getdel(key)
        except RedisError as error:
            raise AuthUnavailable("验证码服务暂时不可用") from error
        return isinstance(stored, str) and bool(answer) and hmac.compare_digest(stored, answer)

    # ---- 账号 ----

    def _user_row(self, email: str) -> tuple[object, ...] | None:
        with contextlib.closing(self._db.connect()) as connection:
            row = connection.execute(
                "SELECT email, nickname, avatar, created_at FROM users WHERE email = ?",
                (email,),
            ).fetchone()
        return None if row is None else tuple(row)

    @staticmethod
    def _to_user(row: tuple[object, ...]) -> User:
        return User(
            email=str(row[0]),
            nickname=str(row[1]),
            avatar=str(row[2]),
            created_at=str(row[3]),
        )

    def user(self, email: str) -> User | None:
        row = self._user_row(normalize_email(email))
        return self._to_user(row) if row is not None else None

    def register(
        self,
        *,
        email: str,
        password: str,
        nickname: str,
        avatar: str,
        captcha_id: str,
        captcha_code: str,
    ) -> Session:
        normalized = normalize_email(email)
        validate_password(password)
        nickname_text = validate_nickname(nickname)
        if avatar not in available_avatars():
            raise UserError("请选择一个头像")
        if not self.check_captcha(captcha_id, captcha_code):
            raise UserError("验证码不正确或已过期")
        password_hash = _hash_password(password)
        created_at = _now()
        try:
            with contextlib.closing(self._db.connect()) as connection, connection:
                connection.execute(
                    "INSERT INTO users (email, password_hash, nickname, avatar, created_at)"
                    " VALUES (?, ?, ?, ?, ?)",
                    (normalized, password_hash, nickname_text, avatar, created_at),
                )
        except sqlite3.IntegrityError as error:
            raise EmailTaken("这个邮箱已经注册过了") from error
        user = User(normalized, nickname_text, avatar, created_at)
        return Session(token=self._create_session(normalized), user=user)

    def login(self, *, email: str, password: str) -> Session:
        try:
            normalized = normalize_email(email)
        except UserError as error:
            raise UserError("邮箱或密码不正确") from error
        with contextlib.closing(self._db.connect()) as connection:
            row = connection.execute(
                "SELECT email, nickname, avatar, created_at, password_hash"
                " FROM users WHERE email = ?",
                (normalized,),
            ).fetchone()
        if row is None or not _verify_password(password, str(row[4])):
            raise UserError("邮箱或密码不正确")
        user = self._to_user(tuple(row[:4]))
        return Session(token=self._create_session(normalized), user=user)

    def change_password(self, *, email: str, current_password: str, new_password: str) -> None:
        normalized = normalize_email(email)
        validate_password(new_password)
        if new_password == current_password:
            raise UserError("新密码不能和当前密码相同")
        with contextlib.closing(self._db.connect()) as connection, connection:
            row = connection.execute(
                "SELECT password_hash FROM users WHERE email = ?", (normalized,)
            ).fetchone()
            if row is None or not _verify_password(current_password, str(row[0])):
                raise UserError("当前密码不正确")
            connection.execute(
                "UPDATE users SET password_hash = ? WHERE email = ?",
                (_hash_password(new_password), normalized),
            )

    # ---- 会话 ----

    def _create_session(self, email: str) -> str:
        token = secrets.token_urlsafe(32)
        try:
            self._redis.setex(
                f"{_SESSION_KEY}{_token_hash(token)}",
                SESSION_DAYS * 24 * 3600,
                email,
            )
        except RedisError as error:
            raise AuthUnavailable("登录服务暂时不可用") from error
        return token

    def user_for_token(self, token: str) -> User | None:
        if not token:
            return None
        try:
            email = self._redis.get(f"{_SESSION_KEY}{_token_hash(token)}")
        except RedisError as error:
            raise AuthUnavailable("登录服务暂时不可用") from error
        if not isinstance(email, str) or not email:
            return None
        row = self._user_row(email)
        return self._to_user(row) if row is not None else None

    def logout(self, token: str) -> None:
        try:
            self._redis.delete(f"{_SESSION_KEY}{_token_hash(token)}")
        except RedisError as error:
            raise AuthUnavailable("登录服务暂时不可用") from error
