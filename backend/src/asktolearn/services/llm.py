"""一次性模型调用：摘要、学习分析、问卷出题、主观题批改、画板旁观都走这里。

这些调用都是单轮的：没有工具、没有记忆、没有历史，进去一段提示词（可能带图），出来一条
文本或一份结构化结果。模型设置也用同一套：会话头由调用方给的固定 id 派生，思考强度取最低档
——它们都在响应头之前或按定时器发出，学生等的不是模型深思。

超时由调用方传秒数（有的要抢在反代的读超时之前），异常也留给调用方翻译：这里不吞异常，
也不替谁决定失败时返回 None 还是抛自己的错误。
"""

import asyncio
import uuid
from collections.abc import Sequence
from typing import TypeVar, overload

from pydantic_ai import Agent, BinaryContent, ModelSettings
from pydantic_ai.models import Model

from asktolearn.agents.tutor import build_model_settings
from asktolearn.config import Settings, ThinkingLevel

# deepseek 方言能设的最低档；它没有"关闭"（见 AGENTS.md），所以不用 off。
SUMMARY_THINKING: ThinkingLevel = "low"

OutputT = TypeVar("OutputT")

# 一次性调用的输入：一段文字，或者文字加图片（主观题批改、画板旁观）。
Prompt = str | Sequence[str | BinaryContent]


def quick_model_settings(settings: Settings, session_id: str) -> ModelSettings | None:
    """摘要、旁观这类要抢在响应头之前或定时发出的调用：思考用最低档，其他方言不带这个字段。"""
    return build_model_settings(
        settings, session_id, SUMMARY_THINKING if settings.llm_provider == "deepseek" else None
    )


def session_id_for(chat_id: str) -> str:
    # 同一个对话得到同一个值；对话 id 由客户端提供，不原样转给第三方网关。
    return str(uuid.uuid5(uuid.NAMESPACE_URL, chat_id))


@overload
async def run_once(
    model: Model | str | None,
    *,
    instructions: str,
    prompt: Prompt,
    model_settings: ModelSettings | None = None,
    max_wait: float | None = None,
) -> str: ...


@overload
async def run_once(
    model: Model | str | None,
    *,
    instructions: str,
    prompt: Prompt,
    model_settings: ModelSettings | None = None,
    output_type: type[OutputT],
    max_wait: float | None = None,
) -> OutputT: ...


async def run_once(
    model: Model | str | None,
    *,
    instructions: str,
    prompt: Prompt,
    model_settings: ModelSettings | None = None,
    output_type: type[OutputT] | None = None,
    max_wait: float | None = None,
) -> str | OutputT:
    """建一个只有系统提示的 Agent，跑一次，返回它的输出。

    `max_wait` 是这次调用的总预算（秒）；None 表示由调用方在更外层控制。建 Agent 也会失败
    （模型标识不认识、缺密钥），所以它和 `run` 一起算在这次调用的预算和异常里。
    """
    agent: Agent[None, str | OutputT] = Agent(
        model, output_type=output_type or str, instructions=instructions
    )
    if max_wait is None:
        result = await agent.run(prompt, model_settings=model_settings)
    else:
        async with asyncio.timeout(max_wait):
            result = await agent.run(prompt, model_settings=model_settings)
    return result.output
