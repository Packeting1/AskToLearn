"""show_mindmap：大纲校验、工具的回复和重试、不进压缩摘要。"""

from typing import Any

import pytest
from pydantic_ai.messages import (
    ModelMessage,
    ModelRequest,
    ModelResponse,
    TextPart,
    ToolCallPart,
    ToolReturnPart,
)
from pydantic_ai.models.function import AgentInfo, FunctionModel
from pydantic_ai.ui.vercel_ai.request_types import TextUIPart, ToolOutputAvailablePart, UIMessage

from asktolearn.agents.tutor import build_tutor_agent
from asktolearn.config import Settings
from asktolearn.services.compaction import compact
from asktolearn.services.mindmap import MAX_NODES, validate_outline

GOOD = "极限\n  - 定义\n    - ε-δ\n  - 性质\n"


def test_a_well_formed_outline_passes() -> None:
    assert validate_outline(GOOD) == GOOD
    assert validate_outline("根\n  甲\n  乙")


@pytest.mark.parametrize(
    ("outline", "message"),
    [
        ("  根\n  甲\n  乙", "第 1 行：第一行必须是根节点"),
        ("根\n 甲\n  乙", "第 2 行：缩进必须是 2 个空格"),
        ("根\n\t甲\n  乙", "第 2 行：缩进必须是 2 个空格"),
        ("根\n  甲\n根二", "第 3 行：只能有一个根节点"),
        ("根\n  甲\n      乙", "第 3 行：缩进一次只能加深一级"),
        ("根\n  甲\n    乙\n      丙\n        丁", "第 5 行：最多 4 级"),
        ("根\n  甲\n  - ", "第 3 行：节点文字为空"),
        ("根\n  甲\n  " + "字" * 31, "第 3 行：节点文字超过 30 字"),
        ("根\n  甲", "节点共 2 个"),
        ("根\n" + "".join(f"  节点{i}\n" for i in range(MAX_NODES)), f"节点共 {MAX_NODES + 1} 个"),
    ],
)
def test_a_bad_outline_names_the_offending_line(outline: str, message: str) -> None:
    with pytest.raises(ValueError, match=message):
        validate_outline(outline)


def _run(args: dict[str, Any]) -> list[ModelMessage]:
    seen: list[ModelMessage] = []

    def reply(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        seen[:] = messages
        last = messages[-1]
        if isinstance(last, ModelRequest) and any(
            isinstance(p, ToolReturnPart) for p in last.parts
        ):
            return ModelResponse(parts=[TextPart("好")])
        return ModelResponse(parts=[ToolCallPart("show_mindmap", args)])

    agent = build_tutor_agent(Settings(llm_model="mock"))
    with agent.override(model=FunctionModel(reply)):
        agent.run_sync("梳理一下")
    return seen


def test_a_mindmap_is_acknowledged() -> None:
    last = _run({"title": "极限", "outline": GOOD})[-1]

    assert isinstance(last, ModelRequest)
    (part,) = last.parts
    assert isinstance(part, ToolReturnPart)
    assert "已展示给学生" in str(part.content)


def test_a_bad_mindmap_is_sent_back_with_the_line() -> None:
    last = _run({"title": "极限", "outline": "根\n    甲\n  乙"})[-1]

    assert isinstance(last, ModelRequest)
    (part,) = last.parts
    assert isinstance(part, ToolReturnPart)
    assert part.outcome == "retried"
    assert "第 2 行" in str(part.content)


async def test_the_outline_stays_out_of_the_summary() -> None:
    prompts: list[str] = []

    async def summarize(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        prompts.append(str(messages))
        return ModelResponse(parts=[TextPart("摘要")])

    messages = [
        UIMessage(id="u0", role="user", parts=[TextUIPart(text="梳理极限")]),
        UIMessage(
            id="a0",
            role="assistant",
            parts=[
                ToolOutputAvailablePart(
                    type="tool-show_mindmap",
                    tool_call_id="c1",
                    input={"title": "极限", "outline": "秘密根\n  甲\n  乙"},
                    output="已展示给学生。",
                ),
                TextUIPart(text="主线是定义到性质"),
            ],
        ),
        *[
            UIMessage(
                id=f"m{i}", role="user" if i % 2 else "assistant", parts=[TextUIPart(text="x")]
            )
            for i in range(1, 5)
        ],
    ]

    result = await compact(messages, model=FunctionModel(summarize), max_wait=5, keep_last=4)

    assert result[0].id.startswith("compaction-")
    assert "秘密根" not in prompts[0]
    assert "主线是定义到性质" in prompts[0]
