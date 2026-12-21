"""账号接口：图形验证码、头像列表、注册、登录、退出和当前用户。"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, Field

from asktolearn.api.auth import require_current_user
from asktolearn.services.captcha import new_captcha
from asktolearn.services.user_context import clear_current_user_key
from asktolearn.services.users import (
    CAPTCHA_TTL_SECONDS,
    EmailTaken,
    User,
    UserError,
    UserStore,
    available_avatars,
)

router = APIRouter(prefix="/auth")
_logout_bearer = HTTPBearer(auto_error=False)


def _users(request: Request) -> UserStore:
    store: UserStore | None = getattr(request.app.state, "users", None)
    if store is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "用户系统没有启用")
    return store


class UserView(BaseModel):
    email: str
    nickname: str
    avatar: str
    created_at: str

    @classmethod
    def of(cls, user: User) -> "UserView":
        return cls(
            email=user.email,
            nickname=user.nickname,
            avatar=user.avatar,
            created_at=user.created_at,
        )


class SessionView(BaseModel):
    token: str
    user: UserView


class AvatarList(BaseModel):
    avatars: list[str]
    url_prefix: str = "/avatars/"


class CaptchaView(BaseModel):
    id: str
    image: str
    expires_in: int = int(CAPTCHA_TTL_SECONDS)


class RegisterPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str = Field(max_length=254)
    password: str = Field(max_length=128)
    captcha_id: str = Field(min_length=1, max_length=128)
    captcha_code: str = Field(min_length=1, max_length=12)
    nickname: str = Field(max_length=64)
    avatar: str = Field(min_length=1, max_length=128)


class LoginPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str = Field(max_length=254)
    password: str = Field(max_length=128)


class ChangePasswordPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    current_password: str = Field(max_length=128)
    new_password: str = Field(max_length=128)


@router.get("/avatars")
def list_avatars() -> AvatarList:
    return AvatarList(avatars=available_avatars())


@router.get("/captcha")
def captcha(request: Request) -> CaptchaView:
    store = _users(request)
    image = new_captcha()
    captcha_id, expires_in = store.add_captcha(image.code)
    return CaptchaView(id=captcha_id, image=image.image, expires_in=expires_in)


@router.post("/register")
def register(body: RegisterPayload, request: Request) -> SessionView:
    try:
        session = _users(request).register(
            email=body.email,
            password=body.password,
            nickname=body.nickname,
            avatar=body.avatar,
            captcha_id=body.captcha_id,
            captcha_code=body.captcha_code,
        )
    except EmailTaken as error:
        raise HTTPException(status.HTTP_409_CONFLICT, str(error)) from error
    except UserError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from error
    return SessionView(token=session.token, user=UserView.of(session.user))


@router.post("/login")
def login(body: LoginPayload, request: Request) -> SessionView:
    try:
        session = _users(request).login(email=body.email, password=body.password)
    except UserError as error:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, str(error)) from error
    return SessionView(token=session.token, user=UserView.of(session.user))


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_logout_bearer)],
) -> Response:
    token = credentials.credentials if credentials is not None else ""
    if token:
        _users(request).logout(token)
    clear_current_user_key()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/me")
def me(user: Annotated[User, Depends(require_current_user)]) -> UserView:
    return UserView.of(user)


@router.post("/change-password", status_code=status.HTTP_204_NO_CONTENT)
def change_password(
    body: ChangePasswordPayload,
    request: Request,
    user: Annotated[User, Depends(require_current_user)],
) -> Response:
    try:
        _users(request).change_password(
            email=user.email,
            current_password=body.current_password,
            new_password=body.new_password,
        )
    except UserError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from error
    return Response(status_code=status.HTTP_204_NO_CONTENT)
