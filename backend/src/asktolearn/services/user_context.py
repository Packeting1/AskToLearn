"""请求级的当前用户标识。

鉴权依赖在收到合法的用户会话后把用户键放进 ContextVar；每个请求在独立的 asyncio
任务 / 线程上下文里处理（`asyncio.to_thread` 会复制上下文），所以并发的多个用户
不会互相串数据。没有设置时返回空串，直接构造 store（单元测试、命令行）走的仍是
传入的原始路径 / 空所有者。
"""

import hashlib
from contextvars import ContextVar

_current_user_key: ContextVar[str] = ContextVar("asktolearn_current_user_key", default="")


def user_key(email: str) -> str:
    """邮箱归一化后的稳定短键：只含十六进制字符，可安全用作目录名。"""
    normalized = email.strip().lower()
    if not normalized:
        return ""
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:32]


def set_current_user_key(key: str) -> None:
    _current_user_key.set(key)


def clear_current_user_key() -> None:
    _current_user_key.set("")


def current_user_key() -> str:
    return _current_user_key.get()
