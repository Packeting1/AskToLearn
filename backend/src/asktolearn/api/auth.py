"""访问令牌校验。"""

import secrets
from typing import Annotated

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from asktolearn.api.deps import get_app_settings
from asktolearn.config import Settings

_bearer = HTTPBearer(auto_error=False)


async def require_access_token(
    settings: Annotated[Settings, Depends(get_app_settings)],
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> None:
    if settings.access_token is None:
        return
    expected = settings.access_token.get_secret_value()
    if credentials is None or not secrets.compare_digest(credentials.credentials, expected):
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            "访问令牌无效",
            headers={"WWW-Authenticate": "Bearer"},
        )
