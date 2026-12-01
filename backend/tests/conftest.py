import os
from pathlib import Path

import pytest
from pydantic_ai import models

# 单元测试不允许意外访问真实模型；需要模型时显式使用 TestModel / FunctionModel。
models.ALLOW_MODEL_REQUESTS = False


@pytest.fixture(autouse=True)
def _isolated_env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    # 防止开发机上的 ASKTOLEARN_* 环境变量和 backend/.env 影响测试结果。
    for key in list(os.environ):
        if key.startswith("ASKTOLEARN_"):
            monkeypatch.delenv(key)
    monkeypatch.chdir(tmp_path)
