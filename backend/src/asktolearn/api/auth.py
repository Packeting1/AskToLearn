"""登录用户校验。后台令牌只能用于后台接口和题库共享管理接口（见 admin_auth）。"""

import asyncio
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from asktolearn.services.admin_auth import ADMIN_EMAIL, AdminAuth
from asktolearn.services.user_context import set_current_user_key, user_key
from asktolearn.services.users import AuthUnavailable, User, UserStore

_bearer = HTTPBearer(auto_error=False)


def bearer_value(request: Request, credentials: HTTPAuthorizationCredentials | None) -> str | None:
    if credentials is not None:
        return credentials.credentials
    header = request.headers.get("authorization", "")
    scheme, _, value = header.partition(" ")
    if scheme.lower() == "bearer" and value.strip():
        return value.strip()
    return None


def _resolve_user(
    request: Request, credentials: HTTPAuthorizationCredentials | None
) -> User | None:
    token = bearer_value(request, credentials)
    if token is None:
        return None
    users: UserStore | None = getattr(request.app.state, "users", None)
    if users is not None:
        user = users.user_for_token(token)
        if user is not None:
            return user
    admin_auth: AdminAuth | None = getattr(request.app.state, "admin_auth", None)
    if admin_auth is not None and admin_auth.verify(token):
        return User(email=ADMIN_EMAIL, nickname="管理员", avatar="", created_at="")
    return None


async def require_current_user(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> User:
    try:
        user = await asyncio.to_thread(_resolve_user, request, credentials)
    except AuthUnavailable as error:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(error)) from error
    if user is not None:
        set_current_user_key(user_key(user.email))
        return user
    raise HTTPException(
        status.HTTP_401_UNAUTHORIZED,
        "请先登录",
        headers={"WWW-Authenticate": "Bearer"},
    )
