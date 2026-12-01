"""长对话压缩（Compaction）：估算、摘要形状、缓存、失败降级，以及 `/chat` 的接入。"""

import asyncio
import logging
from collections.abc import AsyncIterator
from typing import Literal

import pytest
from fastapi.testclient import TestClient
from pydantic_ai.messages import ModelMessage, ModelRequest, ModelResponse, TextPart, UserPromptPart
from pydantic_ai.models.function import AgentInfo, FunctionModel
from pydantic_ai.models.test import TestModel
from pydantic_ai.ui.vercel_ai import VercelAIAdapter
from pydantic_ai.ui.vercel_ai.request_types import FileUIPart, TextUIPart, UIMessage

from asktolearn.app import create_app
from asktolearn.config import OFFLINE_MODEL, Settings
from asktolearn.services import compaction
from asktolearn.services.compaction import (
    SUMMARY_INSTRUCTIONS,
    SUMMARY_PREFIX,
    clear_summary_cache,
    compact,
    estimate_tokens,
    needs_compaction,
)

SUMMARY_TEXT = "之前问了几道极限题，讲过等价无穷小的替换条件。"


@pytest.fixture(autouse=True)
def _clear_summary_cache() -> None:
    clear_summary_cache()


def _message(index: int, role: Literal["user", "assistant"], text: str) -> UIMessage:
    return UIMessage(id=f"m{index}", role=role, parts=[TextUIPart(text=text)])


def _history(turns: int = 4, text: str = "这道极限题怎么做？") -> list[UIMessage]:
    """若干轮交替的问答，最后一条是新的提问——和 `/chat` 实际收到的一样。"""
    messages: list[UIMessage] = []
    for turn in range(turns):
        messages.append(_message(turn * 2, "user", f"第{turn}题：{text}"))
        messages.append(_message(turn * 2 + 1, "assistant", f"第{turn}题这样解：{text}"))
    messages.append(_message(turns * 2, "user", f"第{turns}题：{text}"))
    return messages


def _ids(messages: list[UIMessage]) -> list[str]:
    return [message.id for message in messages]


def _summary_settings(**overrides: object) -> Settings:
    values: dict[str, object] = {
        "llm_model": OFFLINE_MODEL,
        "compaction_enabled": True,
        "llm_context_tokens": 100,
        "compaction_ratio": 0.5,
    }
    values.update(overrides)
    return Settings(**values)  # type: ignore[arg-type]


def _counting_model(calls: list[int]) -> FunctionModel:
    # Agent.run 走非流式请求，所以要用 function 而不是 stream_function。
    async def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        calls.append(1)
        return ModelResponse(parts=[TextPart(content=SUMMARY_TEXT)])

    return FunctionModel(respond)


def _chat_body(messages: list[UIMessage]) -> dict[str, object]:
    return {
        "id": "chat-1",
        "trigger": "submit-message",
        "messages": [message.model_dump(by_alias=True, mode="json") for message in messages],
    }


def test_estimation_counts_text_images_and_per_message_overhead() -> None:
    chinese = [_message(0, "user", "什么是极限？")]
    # 6 个全角字符按 1 token 算，加每条消息的固定开销。
    assert estimate_tokens(chinese) == 6 + 4
    assert estimate_tokens([_message(0, "user", "hello world")]) == 11 // 4 + 4

    image = FileUIPart(media_type="image/png", url="data:image/png;base64,AAAA")
    with_file = [UIMessage(id="m0", role="user", parts=[image])]
    assert estimate_tokens(with_file) == 1000 + 4


def test_compaction_needs_the_switch_and_the_threshold() -> None:
    short = [_message(0, "user", "什么是极限？")]
    long = [_message(0, "user", "极限" * 200)]

    settings = _summary_settings()
    assert needs_compaction(short, settings) is False
    assert needs_compaction(long, settings) is True
    # 阈值以上但开关没开，就不该动历史。
    assert needs_compaction(long, _summary_settings(compaction_enabled=False)) is False


async def test_compact_puts_a_summary_in_front_of_the_recent_turns() -> None:
    messages = _history()
    result = await compact(messages, model=TestModel(custom_output_text=SUMMARY_TEXT), keep_last=4)

    # 9 条：从第 4 条（user）起保留 5 条，前面 4 条压成一条摘要。
    assert len(result) == 6
    summary, *kept = result
    assert summary.role == "user"
    assert summary.id.startswith("compaction-")
    assert isinstance(summary.parts[0], TextUIPart)
    assert summary.parts[0].text == f"{SUMMARY_PREFIX}\n{SUMMARY_TEXT}"
    assert _ids(kept) == _ids(messages[4:])

    # 压缩后的历史仍然能交给适配器：摘要是 user 消息，和保留段的第一条提问合成同一个请求。
    loaded = VercelAIAdapter.load_messages(result)
    assert [type(message).__name__ for message in loaded] == [
        "ModelRequest",
        "ModelResponse",
        "ModelRequest",
        "ModelResponse",
        "ModelRequest",
    ]
    first = loaded[0]
    assert isinstance(first, ModelRequest)
    assert len(first.parts) == 2


async def test_compact_does_not_split_a_turn() -> None:
    messages = _history()
    # 9 - 6 = 3 落在 assistant 上，于是往前退到第 2 条（user），保留 7 条。
    result = await compact(messages, model=TestModel(custom_output_text=SUMMARY_TEXT), keep_last=6)

    assert result[0].role == "user"
    assert _ids(result[1:]) == _ids(messages[2:])
    assert len(result) == 8


async def test_compact_always_keeps_the_latest_message() -> None:
    messages = _history()
    result = await compact(messages, model=TestModel(custom_output_text=SUMMARY_TEXT), keep_last=0)

    assert result[-1].id == messages[-1].id


async def test_compact_leaves_a_short_history_alone() -> None:
    messages = _history(turns=1)
    result = await compact(messages, model=TestModel(custom_output_text=SUMMARY_TEXT), keep_last=6)

    assert _ids(result) == _ids(messages)


async def test_compact_falls_back_when_the_model_fails(caplog: pytest.LogCaptureFixture) -> None:
    async def broken(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        raise RuntimeError("模型挂了")

    messages = _history()
    with caplog.at_level(logging.WARNING):
        result = await compact(messages, model=FunctionModel(broken), keep_last=4)

    assert _ids(result) == _ids(messages)
    assert "模型挂了" in caplog.text
    assert "压缩历史失败" in caplog.text


async def test_compact_falls_back_when_the_model_is_too_slow(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    async def slow(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        await asyncio.sleep(1)
        return ModelResponse(parts=[TextPart(content=SUMMARY_TEXT)])

    monkeypatch.setattr(compaction, "_SUMMARY_TIMEOUT", 0.01)  # pyright: ignore[reportPrivateUsage]

    messages = _history()
    with caplog.at_level(logging.WARNING):
        result = await compact(messages, model=FunctionModel(slow), keep_last=4)

    assert _ids(result) == _ids(messages)
    assert "压缩历史失败" in caplog.text


async def test_the_same_history_is_summarized_once_per_chat() -> None:
    calls: list[int] = []
    model = _counting_model(calls)
    messages = _history()

    first = await compact(messages, model=model, keep_last=4, chat_id="chat-1")
    second = await compact(messages, model=model, keep_last=4, chat_id="chat-1")
    assert len(calls) == 1
    assert _ids(first) == _ids(second)

    # 另一个对话、或者被压缩的部分变了，都得重新总结。
    await compact(messages, model=model, keep_last=4, chat_id="chat-2")
    assert len(calls) == 2
    longer = [*messages, _message(9, "assistant", "好"), _message(10, "user", "再讲一遍")]
    await compact(longer, model=model, keep_last=4, chat_id="chat-1")
    assert len(calls) == 3


def test_chat_still_answers_when_the_summary_fails() -> None:
    async def stream(messages: list[ModelMessage], info: AgentInfo) -> AsyncIterator[str]:
        if SUMMARY_INSTRUCTIONS in (info.instructions or ""):
            raise RuntimeError("摘要模型挂了")
        yield "照常回答"

    app = create_app(_summary_settings())
    client = TestClient(app)
    with app.state.services.tutor_agent.override(model=FunctionModel(stream_function=stream)):
        response = client.post("/chat", json=_chat_body(_history()))

    assert response.status_code == 200
    assert "照常回答" in response.text


def test_the_model_receives_the_summary_instead_of_the_old_turns() -> None:
    seen: list[list[str]] = []

    async def stream(messages: list[ModelMessage], info: AgentInfo) -> AsyncIterator[str]:
        seen.append(
            [
                part.content
                for message in messages
                if isinstance(message, ModelRequest)
                for part in message.parts
                if isinstance(part, UserPromptPart) and isinstance(part.content, str)
            ]
        )
        yield "解得对"

    app = create_app(_summary_settings())
    client = TestClient(app)
    with app.state.services.tutor_agent.override(model=FunctionModel(stream_function=stream)):
        response = client.post("/chat", json=_chat_body(_history()))

    assert response.status_code == 200
    assert "解得对" in response.text
    prompts = seen[0]
    # 摘要在历史最前面，旧内容不再整段发给模型；最近的提问还在。
    assert prompts[0].startswith(SUMMARY_PREFIX)
    assert not any("第0题" in prompt for prompt in prompts)
    assert any("第3题" in prompt for prompt in prompts)
