import os
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi import Request
from fastapi.security import HTTPAuthorizationCredentials
from pydantic_ai import models

from asktolearn.services.users import User


def _legacy_user(
    _request: Request, _credentials: HTTPAuthorizationCredentials | None
) -> User:
    return User(email="", nickname="", avatar="", created_at="")


# 单元测试不允许意外访问真实模型；需要模型时显式使用 TestModel / FunctionModel。
models.ALLOW_MODEL_REQUESTS = False


@pytest.fixture(autouse=True)
def _isolated_env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    # 防止开发机上的 ASKTOLEARN_* 环境变量和 backend/.env 影响测试结果。
    for key in list(os.environ):
        if key.startswith("ASKTOLEARN_"):
            monkeypatch.delenv(key)
    monkeypatch.chdir(tmp_path)


@pytest.fixture(autouse=True)
def _legacy_test_user(
    monkeypatch: pytest.MonkeyPatch, request: pytest.FixtureRequest
) -> Iterator[None]:
    """旧接口测试默认当作已登录（空用户键 → 沿用传入的 data/memory.db 路径）。

    新账号 / 隔离测试写在 test_accounts.py，走真实会话校验，不跳过这里也没关系——
    只跳过那个文件，其余旧测试不用逐个改请求头。
    """
    if "test_accounts" in request.node.nodeid:
        yield
        return
    monkeypatch.setattr("asktolearn.api.auth._resolve_user", _legacy_user)
    yield
