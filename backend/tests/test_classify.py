"""POST /classify：把一条提问归到四科之一，并给一个简短考点。

分类是后台调用：模型走得通就用模型，走不通（报错、超时、输出不合格、离线模型）一律退回
关键词启发式，接口始终 200，前端不用为它写失败分支。
"""

import asyncio
import dataclasses
import logging
from typing import Any, cast

import pytest
from fastapi.testclient import TestClient
from pydantic_ai import Agent
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart, ToolCallPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from asktolearn.app import create_app
from asktolearn.config import OFFLINE_MODEL, Settings
from asktolearn.runtime import Services
from asktolearn.services import conversation_topics
from asktolearn.services.conversation_topics import (
    MAX_TOPIC_CHARS,
    Classification,
    classify,
    heuristic,
)


def _client(**overrides: Any) -> TestClient:
    # "mock" 只是占位：测试里把 agent 换成 FunctionModel，不会真的去解析模型标识。
    overrides.setdefault("llm_model", "mock")
    return TestClient(create_app(Settings(**overrides)), "http://localhost")


def _with_model(client: TestClient, model: FunctionModel) -> None:
    services = cast(Services, client.app.state.services)  # type: ignore[attr-defined]
    client.app.state.services = dataclasses.replace(  # type: ignore[attr-defined]
        services, tutor_agent=Agent(model, deps_type=type(None))
    )


def _model(payload: dict[str, Any] | Exception) -> FunctionModel:
    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        if isinstance(payload, Exception):
            raise payload
        return ModelResponse(parts=[ToolCallPart("final_result", payload)])

    return FunctionModel(respond)


def _classify(client: TestClient, **body: Any) -> Any:
    return client.post("/classify", json={"text": "求极限", **body})


# ---- 启发式 ----


@pytest.mark.parametrize(
    ("text", "subject", "topic"),
    [
        ("这道题求极限怎么做", "math2", "极限"),
        ("二重积分的极坐标怎么换", "math2", "二重积分"),
        ("矩阵的特征值怎么求", "math2", "特征值"),
        ("剩余价值是怎么产生出来的", "politics", "剩余价值"),
        ("唯物辩证法的三大规律是什么", "politics", "唯物辩证法"),
        ("新民主主义革命的性质", "politics", "新民主主义革命"),
        ("这个长难句怎么划分成分", "english2", "长难句"),
        ("大作文第一段怎么写", "english2", "写作"),
        ("完形填空总是错一半", "english2", "完形填空"),
        ("进程和线程有什么区别", "cs408", "进程管理"),
        ("TCP 三次握手为什么不是两次", "cs408", "TCP"),
        ("虚拟内存的页面置换策略", "cs408", "虚拟内存"),
    ],
)
def test_keywords_pick_the_subject_and_topic(text: str, subject: str, topic: str) -> None:
    result = heuristic(text)

    assert (result.subject, result.topic) == (subject, topic)
    assert result.source == "heuristic"


def test_nothing_recognisable_is_other() -> None:
    result = heuristic("今天有点学不进去，怎么办")

    assert result.subject == "other"
    assert result.topic == "其他"
    assert result.source == "heuristic"


def test_ordinary_words_are_not_keywords() -> None:
    # 「题」「怎么」这类词到处都是，不能把一句闲聊硬分到某一科。
    assert heuristic("这道题怎么做，怎么想都没思路").subject == "other"


@pytest.mark.parametrize("text", ["求极限", "马原怎么背", "长难句", "进程调度", "闲聊"])
def test_heuristic_confidence_stays_low(text: str) -> None:
    result = heuristic(text)

    assert 0.3 <= result.confidence <= 0.5


def test_more_hits_are_more_confident() -> None:
    assert heuristic("矩阵的特征值").confidence > heuristic("矩阵").confidence


# ---- 接口契约 ----


def test_a_classification_is_returned_with_the_expected_shape() -> None:
    client = _client()
    _with_model(client, _model({"subject": "math2", "topic": "极限", "confidence": 0.9}))

    response = _classify(client, text="x->0 时 sinx/x 的极限")

    assert response.status_code == 200
    assert response.json() == {
        "subject": "math2",
        "topic": "极限",
        "confidence": 0.9,
        "source": "ai",
    }


def test_the_offline_model_still_gives_a_heuristic_answer() -> None:
    # 离线调试模型只会返回固定文本，分类直接走启发式，不发那次调用。
    client = _client(llm_model=OFFLINE_MODEL)

    response = _classify(client, text="进程和线程有什么区别")

    assert response.status_code == 200
    assert response.json() == {
        "subject": "cs408",
        "topic": "进程管理",
        "confidence": 0.4,
        "source": "heuristic",
    }


def test_a_model_failure_falls_back_with_a_200(caplog: pytest.LogCaptureFixture) -> None:
    client = _client()
    _with_model(client, _model(RuntimeError("模型不可用")))

    with caplog.at_level(logging.WARNING):
        response = _classify(client, text="矩阵的秩怎么求")

    assert response.status_code == 200
    assert response.json()["source"] == "heuristic"
    assert response.json()["subject"] == "math2"
    assert "改用启发式" in caplog.text


def test_unstructured_model_text_falls_back() -> None:
    def chatty(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        return ModelResponse(parts=[TextPart("这应该是数学题吧")])

    client = _client()
    _with_model(client, FunctionModel(chatty))

    response = _classify(client, text="求导")

    assert response.status_code == 200
    assert response.json()["source"] == "heuristic"
    assert response.json()["subject"] == "math2"


def test_an_invalid_subject_falls_back() -> None:
    client = _client()
    _with_model(client, _model({"subject": "physics", "topic": "量子力学", "confidence": 0.9}))

    response = _classify(client, text="求极限")

    assert response.status_code == 200
    assert response.json()["source"] == "heuristic"
    assert response.json()["subject"] == "math2"


def test_an_empty_topic_falls_back() -> None:
    client = _client()
    _with_model(client, _model({"subject": "politics", "topic": "   ", "confidence": 0.8}))

    response = _classify(client, text="剩余价值")

    assert response.json()["source"] == "heuristic"
    assert response.json()["topic"] == "剩余价值"


def test_a_slow_model_gives_up_after_the_deadline(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(conversation_topics, "CLASSIFY_TIMEOUT", 0.05)

    async def slow(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        await asyncio.sleep(1)
        return ModelResponse(parts=[ToolCallPart("final_result", {"subject": "math2"})])

    result = asyncio.run(classify(FunctionModel(slow), "求极限"))

    assert result.source == "heuristic"
    assert result.subject == "math2"


# ---- 模型输出的清理 ----


def test_topic_whitespace_is_collapsed_and_long_topics_are_cut() -> None:
    client = _client()
    _with_model(
        client, _model({"subject": "math2", "topic": "  极限\n与\t连续  ", "confidence": 0.7})
    )
    assert _classify(client).json()["topic"] == "极限 与 连续"

    _with_model(client, _model({"subject": "math2", "topic": "极" * 40, "confidence": 0.7}))
    assert _classify(client).json()["topic"] == "极" * MAX_TOPIC_CHARS


@pytest.mark.parametrize(("raw", "expected"), [(1.7, 1.0), (-0.2, 0.0), (0.456, 0.46)])
def test_confidence_is_clamped(raw: float, expected: float) -> None:
    client = _client()
    _with_model(client, _model({"subject": "math2", "topic": "极限", "confidence": raw}))

    assert _classify(client).json()["confidence"] == expected


def test_the_model_sees_the_question_and_the_title() -> None:
    seen: list[ModelMessage] = []

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        seen[:] = messages
        return ModelResponse(
            parts=[ToolCallPart("final_result", {"subject": "math2", "topic": "极限"})]
        )

    client = _client()
    _with_model(client, FunctionModel(respond))

    _classify(client, text="这道题怎么求极限", title="极限问题")

    assert "这道题怎么求极限" in str(seen) and "极限问题" in str(seen)


# ---- 校验与鉴权 ----


def test_requests_need_the_access_token() -> None:
    client = _client(access_token="secret")

    assert _classify(client).status_code == 401
    assert _classify(client, text="求极限").status_code == 401
    assert (
        client.post(
            "/classify",
            json={"text": "求极限"},
            headers={"Authorization": "Bearer wrong"},
        ).status_code
        == 401
    )
    response = client.post(
        "/classify", json={"text": "求极限"}, headers={"Authorization": "Bearer secret"}
    )
    assert response.status_code == 200


@pytest.mark.parametrize(
    ("body", "case"),
    [
        ({"text": "题" * 2001}, "文本过长"),
        ({}, "缺文本"),
        ({"text": "   "}, "空白文本"),
        ({"text": "求极限", "unexpected": 1}, "多余字段"),
        ({"text": "求极限", "title": "题" * 81}, "标题过长"),
    ],
)
def test_bad_bodies_are_rejected(body: dict[str, Any], case: str) -> None:
    client = _client(llm_model=OFFLINE_MODEL)

    assert client.post("/classify", json=body).status_code == 422, case


def test_blank_title_becomes_none() -> None:
    client = _client(llm_model=OFFLINE_MODEL)

    assert _classify(client, title="   ").status_code == 200


# ---- 服务层 ----


def test_a_blank_topic_from_the_model_falls_back_to_keywords(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def fake_run_once(*args: Any, **kwargs: Any) -> Classification:
        return Classification(subject="math2", topic=" ", confidence=0.9, source="ai")

    monkeypatch.setattr(conversation_topics, "run_once", fake_run_once)

    result = asyncio.run(classify("ignored", "求极限"))

    assert result == heuristic("求极限")


def test_the_service_never_raises(monkeypatch: pytest.MonkeyPatch) -> None:
    async def broken_run_once(*args: Any, **kwargs: Any) -> Classification:
        raise TimeoutError("太慢")

    monkeypatch.setattr(conversation_topics, "run_once", broken_run_once)

    result = asyncio.run(classify("ignored", "TCP 三次握手"))

    assert result.source == "heuristic"
    assert result.subject == "cs408"
