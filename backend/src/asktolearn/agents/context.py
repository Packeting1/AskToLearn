"""Agent 的类型，以及前端随每次请求带来的环境信息（画板、正在读的文件、本地时间、讲解细度）。"""

import logging
from datetime import UTC, datetime
from typing import Literal

from pydantic import AwareDatetime, BaseModel, Field, ValidationError
from pydantic_ai import Agent, DeferredToolRequests

logger = logging.getLogger(__name__)


class BoardState(BaseModel):
    strokes: int = Field(ge=0, le=1_000_000)
    updated_at: AwareDatetime | None = None


class FileState(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    page: int | None = Field(default=None, ge=1, le=100_000)


class ClientContext(BaseModel):
    """未知字段忽略：前端以后加字段，旧后端照常工作。"""

    board: BoardState | None = None
    file: FileState | None = None
    local_time: AwareDatetime | None = None
    # 缺省是标准细度，即提示词里的默认风格。
    detail: Literal["brief", "deep"] | None = None


DETAIL_LINES = {
    "brief": "本轮学生要速览：只给结论和一句关键依据，不超过 150 字，不展开步骤、不举例。",
    "deep": (
        "本轮学生要详解：每一步写依据，术语配大白话，先例子后抽象，"
        "可以写长一些，但仍不寒暄、不复述。"
    ),
}


# 每次请求的 deps 就是这份环境信息；请求没带（或带坏了）就是 None。
TutorDeps = ClientContext | None
# 外部工具（出题、询问、看画板）让这一轮以 DeferredToolRequests 结束，等前端交回结果后再续跑。
TutorOutput = str | DeferredToolRequests
TutorAgent = Agent[TutorDeps, TutorOutput]


def parse_client_context(value: object) -> ClientContext | None:
    """校验请求体里的 client_context。环境信息只是提示，坏数据丢掉就行，不能让提问失败。"""
    if value is None:
        return None
    try:
        return ClientContext.model_validate(value)
    except ValidationError as error:
        logger.warning("丢弃格式不对的 client_context：%s", error.error_count())
        return None


def describe_context(context: ClientContext | None) -> str | None:
    """写成一两行提示，让模型知道有什么可看、现在大概是什么情形；没有可写的返回 None。"""
    if context is None:
        return None
    # 「几分钟前」按前端自己的时钟算，免得服务器和学生设备的时差让它变成负数。
    now = context.local_time or datetime.now(UTC)
    lines: list[str] = []
    if context.board is not None and context.board.strokes > 0:
        edited = ""
        if context.board.updated_at is not None:
            minutes = max(0, int((now - context.board.updated_at).total_seconds() // 60))
            edited = f"，{minutes} 分钟前改过" if minutes else "，刚刚改过"
        lines.append(f"学生开着画板（{context.board.strokes} 笔{edited}）。")
    if context.file is not None:
        page = f"第 {context.file.page} 页" if context.file.page else ""
        lines.append(f"学生正在读文件《{' '.join(context.file.name.split())}》{page}。")
    if context.local_time is not None:
        lines.append(f"学生本地时间：{context.local_time:%Y-%m-%d %H:%M}。")
    if context.detail is not None:
        lines.append(DETAIL_LINES[context.detail])
    return "\n".join(lines) or None
