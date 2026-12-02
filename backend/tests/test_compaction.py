"""长对话压缩（Compaction）：估算、摘要形状、滚动摘要、失败降级，以及 `/chat` 的接入。"""

import asyncio
import logging
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any, Literal

import pytest
from fastapi.testclient import TestClient
from pydantic_ai import ModelSettings
from pydantic_ai.messages import ModelMessage, ModelRequest, ModelResponse, TextPart, UserPromptPart
from pydantic_ai.models.function import AgentInfo, FunctionModel
from pydantic_ai.models.test import TestModel
from pydantic_ai.ui.vercel_ai import VercelAIAdapter
from pydantic_ai.ui.vercel_ai.request_types import (
    DynamicToolOutputAvailablePart,
    FileUIPart,
    ReasoningUIPart,
    TextUIPart,
    ToolOutputAvailablePart,
    UIMessage,
)

from asktolearn.api.chat import SUMMARY_THINKING
from asktolearn.app import create_app
from asktolearn.config import OFFLINE_MODEL, Settings
from asktolearn.services.compaction import (
    SUMMARY_INSTRUCTIONS,
    SUMMARY_PREFIX,
    compact,
    estimate_tokens,
    needs_compaction,
)
from asktolearn.services.summaries import StoredSummary, SummaryStore

SUMMARY_TEXT = "之前问了几道极限题，讲过等价无穷小的替换条件。"
MAX_WAIT = 5.0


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


def _recording_model(prompts: list[str]) -> FunctionModel:
    """记下每次摘要请求的提示词。Agent.run 走非流式请求，要用 function 而不是 stream_function。"""

    async def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        prompts.append(
            "".join(
                part.content
                for message in messages
                if isinstance(message, ModelRequest)
                for part in message.parts
                if isinstance(part, UserPromptPart) and isinstance(part.content, str)
            )
        )
        return ModelResponse(parts=[TextPart(content=SUMMARY_TEXT)])

    return FunctionModel(respond)


def _store(tmp_path: Path) -> SummaryStore:
    return SummaryStore(tmp_path / "summaries.db")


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


def test_estimation_counts_tool_output() -> None:
    tool = UIMessage.model_validate(
        {
            "id": "m0",
            "role": "assistant",
            "parts": [
                {
                    "type": "tool-search_questions",
                    "tool_call_id": "t1",
                    "state": "output-available",
                    "input": {},
                    "output": "题" * 100,
                }
            ],
        }
    )
    # 工具输出会经 present_history 变成正文发给模型，估算不能把它当成 0。
    assert estimate_tokens([tool]) == 100 + 4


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
    result = await compact(
        messages, model=TestModel(custom_output_text=SUMMARY_TEXT), max_wait=MAX_WAIT, keep_last=4
    )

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
    result = await compact(
        messages, model=TestModel(custom_output_text=SUMMARY_TEXT), max_wait=MAX_WAIT, keep_last=6
    )

    assert result[0].role == "user"
    assert _ids(result[1:]) == _ids(messages[2:])
    assert len(result) == 8


async def test_compact_always_keeps_the_latest_message() -> None:
    messages = _history()
    result = await compact(
        messages, model=TestModel(custom_output_text=SUMMARY_TEXT), max_wait=MAX_WAIT, keep_last=0
    )

    assert result[-1].id == messages[-1].id


async def test_compact_leaves_a_short_history_alone() -> None:
    messages = _history(turns=1)
    result = await compact(
        messages, model=TestModel(custom_output_text=SUMMARY_TEXT), max_wait=MAX_WAIT, keep_last=6
    )

    assert _ids(result) == _ids(messages)


def _tool_message(index: int, tool: str, args: dict[str, Any], output: object) -> UIMessage:
    part = {
        "type": f"tool-{tool}",
        "toolCallId": f"c{index}",
        "input": args,
        "state": "output-available",
        "output": output,
    }
    return UIMessage.model_validate({"id": f"m{index}", "role": "assistant", "parts": [part]})


@pytest.mark.parametrize(
    ("output", "line"),
    [
        ({"choice": 1, "elapsed_ms": 4000}, "出过题（概念：重要极限，学生选对）"),
        ({"choice": 0, "elapsed_ms": 4000}, "出过题（概念：重要极限，学生选错）"),
        ({"skipped": True}, "出过题（概念：重要极限，学生跳过）"),
    ],
)
async def test_the_summary_keeps_a_line_for_each_quiz(output: dict[str, object], line: str) -> None:
    quiz = {
        "question": "极限等于几？",
        "options": ["0", "1", "不存在"],
        "answer": 1,
        "explanation": "第一个重要极限",
        "concept": "重要极限",
    }
    messages = [
        _message(0, "user", "考考我"),
        _tool_message(1, "ask_question", quiz, output),
        *_history(turns=2)[:5],
    ]
    prompts: list[str] = []

    await compact(messages, model=_recording_model(prompts), max_wait=MAX_WAIT, keep_last=2)

    assert line in prompts[0]
    assert "极限等于几" not in prompts[0]


async def test_the_summary_keeps_what_the_student_was_asked_and_answered() -> None:
    ask = {"question": "你现在在哪个阶段？", "options": ["基础", "强化"], "profile_key": "stage"}
    messages = [
        _message(0, "user", "你好"),
        _tool_message(1, "ask_student", ask, {"choice": 1}),
        _message(2, "user", "继续"),
        *_history(turns=2)[:5],
    ]
    prompts: list[str] = []

    await compact(messages, model=_recording_model(prompts), max_wait=MAX_WAIT, keep_last=2)

    assert "问过学生：你现在在哪个阶段？，答：强化" in prompts[0]


@pytest.mark.parametrize(
    ("output", "line"),
    [
        ({"choice": 1}, "出过真题 math2-2016-1（学生作答）"),
        ({"skipped": True}, "出过真题 math2-2016-1（学生跳过）"),
    ],
)
async def test_the_summary_keeps_a_line_for_a_bank_question(
    output: dict[str, object], line: str
) -> None:
    messages = [
        _message(0, "user", "来一道真题"),
        _tool_message(1, "ask_bank_question", {"question_id": "math2-2016-1"}, output),
        _message(2, "user", "继续"),
        *_history(turns=2)[:5],
    ]
    prompts: list[str] = []

    await compact(messages, model=_recording_model(prompts), max_wait=MAX_WAIT, keep_last=2)

    assert line in prompts[0]


async def test_compact_falls_back_when_the_model_fails(caplog: pytest.LogCaptureFixture) -> None:
    async def broken(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        raise RuntimeError("模型挂了")

    messages = _history()
    with caplog.at_level(logging.WARNING):
        result = await compact(
            messages, model=FunctionModel(broken), max_wait=MAX_WAIT, keep_last=4
        )

    assert _ids(result) == _ids(messages)
    assert "模型挂了" in caplog.text
    assert "压缩历史失败" in caplog.text


async def test_compact_falls_back_when_the_model_is_too_slow(
    caplog: pytest.LogCaptureFixture,
) -> None:
    async def slow(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        await asyncio.sleep(1)
        return ModelResponse(parts=[TextPart(content=SUMMARY_TEXT)])

    messages = _history()
    with caplog.at_level(logging.WARNING):
        result = await compact(messages, model=FunctionModel(slow), max_wait=0.01, keep_last=4)

    assert _ids(result) == _ids(messages)
    assert "压缩历史失败" in caplog.text


async def test_the_same_history_is_summarized_once_per_chat(tmp_path: Path) -> None:
    prompts: list[str] = []
    model = _recording_model(prompts)
    store = _store(tmp_path)
    messages = _history()

    async def run(history: list[UIMessage], chat_id: str) -> list[UIMessage]:
        return await compact(
            history, model=model, max_wait=MAX_WAIT, keep_last=4, chat_id=chat_id, store=store
        )

    first = await run(messages, "chat-1")
    second = await run(messages, "chat-1")
    assert len(prompts) == 1
    assert _ids(first) == _ids(second)

    # 另一个对话里一模一样的开头，不能用别人的摘要。
    await run(messages, "chat-2")
    assert len(prompts) == 2


async def test_a_grown_history_updates_the_saved_summary_instead_of_starting_over(
    tmp_path: Path,
) -> None:
    prompts: list[str] = []
    model = _recording_model(prompts)
    store = _store(tmp_path)
    messages = _history()

    await compact(
        messages, model=model, max_wait=MAX_WAIT, keep_last=4, chat_id="chat-1", store=store
    )
    longer = [
        *messages,
        _message(9, "assistant", "第4题这样解：新内容"),
        _message(10, "user", "第5题：又来了一道"),
    ]
    result = await compact(
        longer, model=model, max_wait=MAX_WAIT, keep_last=4, chat_id="chat-1", store=store
    )

    rolling = prompts[1]
    assert SUMMARY_TEXT in rolling
    # 只带上上次摘要之后新进入压缩区间的轮次（第 4 到 5 条消息），已经总结过的不再重发。
    assert "第2题：" in rolling
    assert "第0题：" not in rolling
    assert "第1题：" not in rolling
    assert _ids(result[1:]) == _ids(longer[6:])
    saved = store.get("chat-1")
    assert saved is not None
    assert saved.covered == 6


async def test_reasoning_removed_from_the_history_does_not_invalidate_the_summary(
    tmp_path: Path,
) -> None:
    prompts: list[str] = []
    model = _recording_model(prompts)
    store = _store(tmp_path)
    messages = _history()
    messages[1].parts.insert(0, ReasoningUIPart(text="思考过程"))
    await compact(
        messages, model=model, max_wait=MAX_WAIT, keep_last=4, chat_id="chat-1", store=store
    )

    # 前端把历史存到本机时会去掉思考过程，重开会话后发来的就是去掉之后的版本。
    reopened = _history()
    await compact(
        reopened, model=model, max_wait=MAX_WAIT, keep_last=4, chat_id="chat-1", store=store
    )

    assert len(prompts) == 1


async def test_a_saved_summary_for_different_content_is_not_reused(tmp_path: Path) -> None:
    prompts: list[str] = []
    model = _recording_model(prompts)
    store = _store(tmp_path)
    messages = _history()
    await compact(
        messages, model=model, max_wait=MAX_WAIT, keep_last=4, chat_id="chat-1", store=store
    )

    # 同一个对话 id，但前面的内容被改了（比如从中间重新生成），摘要讲的已经不是这段了。
    edited = [_message(0, "user", "完全不同的开头"), *messages[1:]]
    await compact(
        edited, model=model, max_wait=MAX_WAIT, keep_last=4, chat_id="chat-1", store=store
    )

    assert len(prompts) == 2
    assert SUMMARY_TEXT not in prompts[1]
    assert "完全不同的开头" in prompts[1]
    assert "第0题：" not in prompts[1]


async def test_a_truncated_conversation_is_summarized_from_scratch(tmp_path: Path) -> None:
    prompts: list[str] = []
    model = _recording_model(prompts)
    store = _store(tmp_path)
    # 存着的摘要覆盖了 6 条，现在对话被截短，压缩区间只剩 4 条。
    store.put("chat-1", StoredSummary(6, "不重要", "旧摘要"))

    await compact(
        _history(), model=model, max_wait=MAX_WAIT, keep_last=4, chat_id="chat-1", store=store
    )

    assert len(prompts) == 1
    assert "旧摘要" not in prompts[0]


async def test_compaction_still_works_when_the_summary_store_is_broken(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    blocked = tmp_path / "taken"
    blocked.mkdir()  # 路径是个目录，SQLite 打不开
    prompts: list[str] = []

    with caplog.at_level(logging.WARNING):
        result = await compact(
            _history(),
            model=_recording_model(prompts),
            max_wait=MAX_WAIT,
            keep_last=4,
            chat_id="chat-1",
            store=SummaryStore(blocked),
        )

    assert result[0].id.startswith("compaction-")
    assert len(prompts) == 1
    assert "摘要失败" in caplog.text


async def test_images_and_tool_calls_stay_out_of_the_summary_request(tmp_path: Path) -> None:
    secret_page = "整页网页的内容" * 50
    image = FileUIPart(media_type="image/png", url="data:image/png;base64,QUJDREVGRw==")
    messages = _history()
    messages[0] = UIMessage(
        id="m0",
        role="user",
        parts=[TextUIPart(text="第0题：看图"), image, ReasoningUIPart(text="私有思考")],
    )
    messages[1] = UIMessage(
        id="m1",
        role="assistant",
        parts=[
            ToolOutputAvailablePart(
                type="tool-web_fetch",
                tool_call_id="call-1",
                input={"url": "https://example.com/secret-url"},
                output=secret_page,
            ),
            DynamicToolOutputAvailablePart(
                tool_name="lookup",
                tool_call_id="call-2",
                input={"q": "秘密查询"},
                output=secret_page,
            ),
            TextUIPart(text="第0题这样解：见上"),
        ],
    )
    prompts: list[str] = []

    result = await compact(
        messages,
        model=_recording_model(prompts),
        max_wait=MAX_WAIT,
        keep_last=4,
        chat_id="chat-1",
        store=_store(tmp_path),
    )

    assert result[0].id.startswith("compaction-")
    prompt = prompts[0]
    assert "（图片）" in prompt
    assert "第0题这样解：见上" in prompt
    for leaked in ("data:image", "QUJDREVGRw", "secret-url", "秘密查询", "整页网页", "私有思考"):
        assert leaked not in prompt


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


def test_the_summary_wait_defaults_to_twenty_seconds() -> None:
    assert Settings().compaction_timeout == 20


def test_compaction_needs_somewhere_to_keep_its_summaries() -> None:
    with pytest.raises(ValueError, match="compaction_path"):
        Settings(compaction_enabled=True, compaction_path="")  # type: ignore[arg-type]


def test_the_summary_is_saved_for_the_next_request(tmp_path: Path) -> None:
    path = tmp_path / "summaries.db"
    app = create_app(_summary_settings(compaction_path=path))
    client = TestClient(app)

    assert client.post("/chat", json=_chat_body(_history())).status_code == 200

    saved = SummaryStore(path).get("chat-1")
    assert saved is not None
    assert saved.covered == 2


@pytest.mark.parametrize(
    ("overrides", "expected"),
    [
        ({"llm_provider": "deepseek", "llm_thinking": "max"}, SUMMARY_THINKING),
        # 其他方言不能带这个字段，否则会被模型服务拒绝或悄悄忽略。
        ({}, None),
    ],
)
def test_the_summary_does_not_use_the_thinking_effort_of_the_answer(
    monkeypatch: pytest.MonkeyPatch, overrides: dict[str, object], expected: str | None
) -> None:
    seen: list[ModelSettings | None] = []

    async def spy(messages: list[UIMessage], *args: object, **kwargs: Any) -> list[UIMessage]:
        seen.append(kwargs["model_settings"])
        return messages

    monkeypatch.setattr("asktolearn.api.chat.compact_if_needed", spy)
    app = create_app(_summary_settings(llm_model=OFFLINE_MODEL, **overrides))

    body = _chat_body(_history())
    if overrides:  # 只有 deepseek 方言接受 thinking 字段
        body["thinking"] = "max"
    response = TestClient(app).post("/chat", json=body)

    assert response.status_code == 200
    assert [(settings or {}).get("thinking") for settings in seen] == [expected]
