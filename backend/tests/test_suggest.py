"""追问建议：输入拼装、清理规则和 /suggest 接口。"""

from typing import Any

from fastapi.testclient import TestClient
from pydantic_ai import Agent
from pydantic_ai.messages import ModelMessage, ModelResponse, ToolCallPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from asktolearn.app import create_app
from asktolearn.config import OFFLINE_MODEL, Settings
from asktolearn.services import suggest


class FakeConcept:
    def __init__(self, display: str) -> None:
        self.display = display


class FakeItem:
    def __init__(self, label: str, value: str | None) -> None:
        self.label = label
        self.value = value


class FakeLearning:
    def profile(self) -> list[FakeItem]:
        return [FakeItem("目标院校", "某大学"), FakeItem("阶段", None)]

    def days_left(self, now: Any = None) -> int:
        return 120

    def weak(self, limit: int, now: Any = None) -> list[FakeConcept]:
        return [FakeConcept("极限")]

    def due(self, limit: int, now: Any = None) -> list[FakeConcept]:
        return [FakeConcept("定积分")]


def test_prompt_has_profile_first_and_the_latest_turns_last() -> None:
    prompt = suggest.build_prompt(
        [("user", "这题怎么做？"), ("assistant", "先求导。")],
        FakeLearning(),  # type: ignore[arg-type]
    )

    assert "目标院校：某大学" in prompt
    assert "距考试：120 天" in prompt
    assert "薄弱知识点：极限" in prompt
    assert "到期待复习：定积分" in prompt
    assert prompt.index("学生画像") < prompt.index("最近的对话")
    assert prompt.endswith("AI：先求导。")


def test_prompt_keeps_going_when_the_store_fails() -> None:
    class Broken:
        def profile(self) -> list[Any]:
            raise RuntimeError("库坏了")

    prompt = suggest.build_prompt([("user", "继续")], Broken())  # type: ignore[arg-type]

    assert "学生：继续" in prompt
    assert "学生画像" not in prompt


def test_clean_keeps_only_useful_questions() -> None:
    # 一行气泡：三条以内；空话（「换个讲法」「为什么」）和太长的都不要。
    long = "这是一句很长很长的建议问题，长到一行放不下也看不出重点"
    kept = suggest.clean(
        [
            "  什么是洛必达法则  ",
            "换个\n讲法",
            "为什么",
            long,
            "",
            "什么是洛必达法则？",
            "泰勒展开怎么用",
            "极值和最值怎么区分",
            "第四个好问题",
        ]
    )

    assert suggest.MAX_QUESTIONS == 3
    assert kept == ["什么是洛必达法则", "泰勒展开怎么用", "极值和最值怎么区分"]


def _client(answer: list[str] | Exception) -> TestClient:
    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        if isinstance(answer, Exception):
            raise answer
        return ModelResponse(parts=[ToolCallPart(info.output_tools[0].name, {"questions": answer})])

    app = create_app(Settings(llm_model=OFFLINE_MODEL))
    import dataclasses

    app.state.services = dataclasses.replace(
        app.state.services, tutor_agent=Agent(FunctionModel(respond), deps_type=type(None))
    )
    return TestClient(app, "http://localhost")


def _post(client: TestClient, **body: Any) -> Any:
    return client.post(
        "/suggest",
        json={
            "conversation_id": "c1",
            "messages": [
                {"role": "user", "text": "极限怎么求？"},
                {"role": "assistant", "text": "先看能不能直接代入。"},
            ],
            **body,
        },
    )


def test_suggestions_are_returned_and_cleaned() -> None:
    client = _client(["为什么要先代入？", "换个讲法", "泰勒展开怎么用"])

    response = _post(client)

    assert response.status_code == 200
    assert response.json() == {"questions": ["为什么要先代入", "泰勒展开怎么用"]}


def test_model_failure_is_503_not_500() -> None:
    client = _client(RuntimeError("boom"))

    assert _post(client).status_code == 503


def test_bad_body_is_422() -> None:
    client = _client(["a"])

    assert _post(client, messages=[]).status_code == 422
    assert _post(client, messages=[{"role": "system", "text": "x"}]).status_code == 422
