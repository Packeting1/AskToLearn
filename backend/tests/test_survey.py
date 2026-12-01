"""调查问卷：静态大纲、答案校验与画像同步、AI 出题与回退、自评注入提示词。"""

import dataclasses
import sqlite3
from pathlib import Path
from typing import Any, cast

import pytest
from fastapi.testclient import TestClient
from pydantic_ai import Agent
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart, ToolCallPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from asktolearn.agents.context import TutorAgent
from asktolearn.agents.prompts import build_instructions
from asktolearn.agents.tutor import build_tutor_agent
from asktolearn.app import create_app
from asktolearn.config import Settings
from asktolearn.runtime import Services
from asktolearn.services import survey_catalog
from asktolearn.services.learning import (
    PROFILE_KEYS,
    LearningStore,
    build_learning_instructions,
)
from asktolearn.services.memory import MemoryStore
from asktolearn.services.plan import PLAN_HEADING, PlanStore
from asktolearn.services.survey import (
    BASICS_SECTION_ID,
    MAX_SURVEY_CHARS,
    SURVEY_HEADING,
    SurveyStore,
    basics_section,
    build_survey_instructions,
    static_section,
)

SUBJECT_SIZES = {"数学二": 12, "英语二": 9, "政治": 12, "408": 15, "基础数学": 12}


def _store(tmp_path: Path) -> SurveyStore:
    return SurveyStore(tmp_path / "memory.db")


def _client(tmp_path: Path, **overrides: object) -> TestClient:
    settings = Settings(
        llm_model="mock",
        memory_enabled=True,
        memory_path=tmp_path / "memory.db",
        **overrides,  # type: ignore[arg-type]
    )
    return TestClient(create_app(settings), "http://localhost")


def _services(client: TestClient) -> Services:
    return cast(Services, client.app.state.services)  # type: ignore[attr-defined]


def _with_model(client: TestClient, model: FunctionModel) -> None:
    client.app.state.services = dataclasses.replace(  # type: ignore[attr-defined]
        _services(client), tutor_agent=Agent(model, deps_type=type(None))
    )


def _topics(count: int, prefix: str = "考点") -> list[dict[str, str]]:
    return [
        {"topic": f"{prefix}{index}", "text": f"「{prefix}{index}」掌握多少"}
        for index in range(count)
    ]


def _model(payload: dict[str, Any]) -> FunctionModel:
    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        return ModelResponse(parts=[ToolCallPart("final_result", payload)])

    return FunctionModel(respond)


# ---- 静态大纲 ----


@pytest.mark.parametrize("subject", survey_catalog.SUBJECTS)
def test_every_subject_has_a_usable_outline(subject: str) -> None:
    section = static_section(subject)

    assert len(section.questions) == SUBJECT_SIZES[subject]
    assert section.source == "static" and section.subject == subject
    ids = [question.id for question in section.questions]
    assert len(set(ids)) == len(ids)
    for question in section.questions:
        assert question.kind == "scale"
        assert question.topic and question.hint
        assert question.id.startswith(survey_catalog.SPECS[subject][2] + "-")
        assert question.topic in question.text


def test_the_outlines_stay_inside_each_syllabus() -> None:
    math = " ".join(survey_catalog.CHAPTERS["数学二"])
    assert "概率" not in math and "级数" not in math and "三重积分" not in math

    english = " ".join(survey_catalog.CHAPTERS["英语二"])
    assert "听力" not in english and "图表" in english

    politics = " ".join(survey_catalog.CHAPTERS["政治"])
    assert all(part in politics for part in ("马原", "毛中特", "史纲", "思修法基", "时政"))

    cs = " ".join(survey_catalog.CHAPTERS["408"])
    assert all(part in cs for part in ("数据结构", "组成原理", "操作系统", "计算机网络"))

    basic = survey_catalog.CHAPTERS["基础数学"]
    assert any(topic.startswith("初中·") for topic in basic)
    assert any(topic.startswith("高中·") for topic in basic)


def test_the_basics_cover_the_whole_profile() -> None:
    section = basics_section()

    assert (section.id, section.source, section.subject) == (BASICS_SECTION_ID, "static", None)
    ids = [question.id for question in section.questions]
    assert len(set(ids)) == len(ids)
    assert {question.profile_key for question in section.questions} == set(PROFILE_KEYS)


def test_a_question_id_only_follows_its_subject_and_topic() -> None:
    first = survey_catalog.question_id("math2", "极限与连续")
    again = survey_catalog.question_id("math2", "  极限与连续 ")

    assert first == again == "math2-极限与连续"
    assert survey_catalog.question_id("eng2", "极限与连续") != first


# ---- 读和写 ----


def test_a_fresh_survey_shows_only_the_basics(tmp_path: Path) -> None:
    body = _client(tmp_path).get("/survey").json()

    assert body["status"] == "none" and body["answers"] == {} and body["updated_at"] is None
    assert [section["id"] for section in body["sections"]] == [BASICS_SECTION_ID]
    assert len(body["sections"][0]["questions"]) == len(survey_catalog.BASICS)


def test_the_status_needs_goal_and_subjects_for_done(tmp_path: Path) -> None:
    client = _client(tmp_path)

    client.put("/survey/answers", json={"answers": {"basics-goal": "本校计算机"}})
    assert client.get("/survey").json()["status"] == "partial"

    client.put("/survey/answers", json={"answers": {"basics-subjects": [0]}})
    assert client.get("/survey").json()["status"] == "done"

    client.put("/survey/answers", json={"answers": {"basics-goal": None}})
    assert client.get("/survey").json()["status"] == "partial"


@pytest.mark.parametrize(
    ("qid", "value"),
    [
        ("basics-stage", 9),
        ("basics-stage", "冲刺"),
        ("basics-stage", True),
        ("basics-style", [0, 9]),
        ("basics-style", "多举例子"),
        ("basics-exam-date", "2026-02-30"),
        ("basics-exam-date", "2026/12/26"),
        ("basics-goal", 42),
        ("basics-goal", "长" * 201),
        ("basics-subjects", [0, 1, 7]),
        ("basics-常考的知识点", 1),
    ],
)
def test_answers_must_match_the_question_kind(tmp_path: Path, qid: str, value: object) -> None:
    client = _client(tmp_path)
    client.post("/survey/sections", json={"subject": "数学二"})

    response = client.put("/survey/answers", json={"answers": {qid: value}})

    assert response.status_code == 422, response.text
    assert client.get("/survey").json()["answers"] == {}


def test_a_bad_answer_rejects_the_whole_batch(tmp_path: Path) -> None:
    client = _client(tmp_path)
    client.post("/survey/sections", json={"subject": "数学二"})

    response = client.put(
        "/survey/answers",
        json={"answers": {"basics-goal": "本校计算机", "math2-极限与连续": 9}},
    )

    assert response.status_code == 422
    assert client.get("/survey").json()["answers"] == {}


def test_the_profile_follows_the_basics_answers(tmp_path: Path) -> None:
    client = _client(tmp_path)

    client.put(
        "/survey/answers",
        json={
            "answers": {
                "basics-goal": " 本校计算机 ",
                "basics-subjects": [0, 1],
                "basics-stage": 2,
                "basics-style": [0, 2],
                "basics-exam-date": "2026-12-26",
            }
        },
    )

    profile = {item["key"]: item["value"] for item in client.get("/learning").json()["profile"]}
    assert profile["goal"] == "本校计算机"
    assert profile["subjects"] == "数学二、英语二"
    assert profile["stage"] == "强化"
    assert profile["style"] == "先讲原理、多举例子"
    assert profile["exam_date"] == "2026-12-26"

    client.put("/survey/answers", json={"answers": {"basics-stage": None}})
    profile = {item["key"]: item["value"] for item in client.get("/learning").json()["profile"]}
    assert profile["stage"] is None


def test_a_section_is_created_once_and_reused(tmp_path: Path) -> None:
    client = _client(tmp_path)

    first = client.post("/survey/sections", json={"subject": "数学二"})
    second = client.post("/survey/sections", json={"subject": "数学二"})

    assert first.status_code == second.status_code == 200
    assert first.json()["section"]["id"] == "math2"
    assert first.json()["section"]["source"] == "static"
    assert second.json()["section"] == first.json()["section"]
    assert len(client.get("/survey").json()["sections"]) == 2

    assert client.post("/survey/sections", json={"subject": "物理"}).status_code == 422


def test_the_answers_and_generated_sections_can_be_cleared(tmp_path: Path) -> None:
    client = _client(tmp_path)
    client.post("/survey/sections", json={"subject": "数学二"})
    client.put(
        "/survey/answers",
        json={"answers": {"basics-goal": "本校计算机", "math2-极限与连续": 1}},
    )

    assert client.delete("/survey").status_code == 204

    body = client.get("/survey").json()
    assert body["status"] == "none" and body["answers"] == {}
    assert [section["id"] for section in body["sections"]] == [BASICS_SECTION_ID]
    # 画像里已经写入的值不动，学生自己去个人资料里改
    profile = {item["key"]: item["value"] for item in client.get("/learning").json()["profile"]}
    assert profile["goal"] == "本校计算机"


def test_one_section_can_be_cleared_without_losing_its_questions(tmp_path: Path) -> None:
    client = _client(tmp_path)
    client.post("/survey/sections", json={"subject": "数学二"})
    client.put(
        "/survey/answers",
        json={"answers": {"basics-goal": "本校计算机", "math2-极限与连续": 1}},
    )

    assert client.delete(f"/survey/sections/{BASICS_SECTION_ID}").status_code == 204
    assert client.get("/survey").json()["answers"] == {"math2-极限与连续": 1}

    assert client.delete("/survey/sections/math2").status_code == 204
    assert client.get("/survey").json()["answers"] == {}

    assert client.delete("/survey/sections/math2").status_code == 204  # 题目还在，只是没答案
    assert client.delete("/survey/sections/物理").status_code == 404


def test_the_survey_needs_the_token_and_memory(tmp_path: Path) -> None:
    assert _client(tmp_path, access_token="secret").get("/survey").status_code == 401
    assert TestClient(create_app(Settings())).get("/survey").status_code == 501
    assert (
        TestClient(create_app(Settings())).put("/survey/answers", json={"answers": {}}).status_code
        == 501
    )
    assert TestClient(create_app(Settings())).delete("/survey").status_code == 501


# ---- AI 出题 ----


def test_the_model_can_write_the_section(tmp_path: Path) -> None:
    payload = {
        "scale": [{"topic": "极限与连续", "text": "极限会算吗"}] + _topics(7, "新考点"),
        "extra": [{"kind": "single", "text": "复习用什么资料", "options": ["真题", "讲义"]}],
    }
    client = _client(tmp_path)
    _with_model(client, _model(payload))

    body = client.post("/survey/sections", json={"subject": "数学二"}).json()["section"]

    assert body["source"] == "ai"
    assert len(body["questions"]) == 9
    assert body["questions"][0]["id"] == "math2-极限与连续"
    extra = body["questions"][-1]
    assert (extra["id"], extra["text"], extra["kind"]) == (
        "math2-q1",
        "复习用什么资料",
        "single",
    )
    assert extra["options"] == ["真题", "讲义"]


def test_a_too_short_answer_from_the_model_falls_back(tmp_path: Path) -> None:
    client = _client(tmp_path)
    _with_model(client, _model({"scale": _topics(3), "extra": []}))

    section = client.post("/survey/sections", json={"subject": "英语二"}).json()["section"]

    assert section["source"] == "static"
    assert len(section["questions"]) == SUBJECT_SIZES["英语二"]


def test_a_malformed_extra_question_falls_back(tmp_path: Path) -> None:
    payload = {
        "scale": _topics(8),
        "extra": [{"kind": "text", "text": "用什么资料", "options": ["真题"]}],
    }
    client = _client(tmp_path)
    _with_model(client, _model(payload))

    assert (
        client.post("/survey/sections", json={"subject": "政治"}).json()["section"]["source"]
        == "static"
    )


def test_a_broken_model_falls_back(tmp_path: Path) -> None:
    def broken(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        raise RuntimeError("模型不可用")

    client = _client(tmp_path)
    _with_model(client, FunctionModel(broken))

    response = client.post("/survey/sections", json={"subject": "408"})

    assert response.status_code == 200
    assert response.json()["section"]["source"] == "static"
    assert len(response.json()["section"]["questions"]) == SUBJECT_SIZES["408"]


def test_regenerating_keeps_only_the_answers_that_still_match(tmp_path: Path) -> None:
    client = _client(tmp_path)
    client.post("/survey/sections", json={"subject": "数学二"})
    client.put(
        "/survey/answers",
        json={"answers": {"math2-极限与连续": 3, "math2-矩阵": 1}},
    )
    payload = {
        "scale": [{"topic": "极限与连续", "text": "极限会算吗"}] + _topics(7, "新考点"),
        "extra": [],
    }
    _with_model(client, _model(payload))

    body = client.post("/survey/sections", json={"subject": "数学二", "regenerate": True}).json()[
        "section"
    ]

    assert body["source"] == "ai"
    assert client.get("/survey").json()["answers"] == {"math2-极限与连续": 3}


def test_regenerating_reports_the_new_questions(tmp_path: Path) -> None:
    client = _client(tmp_path)
    client.post("/survey/sections", json={"subject": "数学二"})

    body = client.post("/survey/sections", json={"subject": "数学二", "regenerate": True}).json()[
        "section"
    ]

    # 模型标识认不出来（测试里的 "mock"）也算不可用，回退静态大纲
    assert body["source"] == "static"
    assert body["questions"] == client.get("/survey").json()["sections"][1]["questions"]


# ---- 自评注入 ----


def _agent(tmp_path: Path) -> tuple[TutorAgent, SurveyStore]:
    path = tmp_path / "memory.db"
    survey_store = SurveyStore(path)
    agent = build_tutor_agent(
        Settings(llm_model="mock"), MemoryStore(path), LearningStore(path), None, survey_store
    )
    return agent, survey_store


def _seen_instructions(agent: TutorAgent) -> str:
    seen: list[str] = []

    def reply(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        seen.append(info.instructions or "")
        return ModelResponse(parts=[TextPart("好")])

    with agent.override(model=FunctionModel(reply)):
        agent.run_sync("你好")
    return seen[0]


def _rated(store: SurveyStore, subject: str, scores: dict[str, int]) -> None:
    prefix = survey_catalog.SPECS[subject][2]
    store.save_section(static_section(subject))
    store.set_answers(
        {survey_catalog.question_id(prefix, topic): score for topic, score in scores.items()}
    )


def test_the_self_assessment_lists_the_lowest_scores_first(tmp_path: Path) -> None:
    store = _store(tmp_path)
    topics = survey_catalog.CHAPTERS["数学二"]
    assert topics[0] == "极限与连续"

    _rated(store, "数学二", {"极限与连续": 3, "一元函数微分学": 0, "矩阵": 4})

    text = build_survey_instructions(store)

    assert text is not None
    assert text.startswith(SURVEY_HEADING)
    assert "数学二：一元函数微分学 没学过、极限与连续 熟练、矩阵 能讲给别人听" in text


def test_without_answers_there_is_no_self_assessment(tmp_path: Path) -> None:
    store = _store(tmp_path)
    store.save_section(static_section("数学二"))

    assert build_survey_instructions(store) is None


def test_the_self_assessment_is_capped_in_length(tmp_path: Path) -> None:
    store = _store(tmp_path)
    for subject in survey_catalog.SUBJECTS:
        _rated(store, subject, {topic: 2 for topic in survey_catalog.CHAPTERS[subject]})

    text = build_survey_instructions(store)

    assert text is not None
    assert len(text) <= MAX_SURVEY_CHARS
    assert text.endswith("…")


def test_the_self_assessment_sits_after_the_learning_summary_and_before_the_plan(
    tmp_path: Path,
) -> None:
    path = tmp_path / "memory.db"
    survey_store = SurveyStore(path)
    plan_store = PlanStore(path)
    agent = build_tutor_agent(
        Settings(llm_model="mock"),
        MemoryStore(path),
        LearningStore(path),
        plan_store,
        survey_store,
    )
    _rated(survey_store, "数学二", {"极限与连续": 1})

    seen = _seen_instructions(agent)

    assert seen.index(build_learning_instructions(LearningStore(path))) < seen.index(SURVEY_HEADING)
    assert seen.index(SURVEY_HEADING) < seen.index(PLAN_HEADING)


def test_the_self_assessment_reaches_the_prompt(tmp_path: Path) -> None:
    agent, store = _agent(tmp_path)
    _rated(store, "数学二", {"极限与连续": 1})

    seen = _seen_instructions(agent)

    assert "数学二：极限与连续 学过但没掌握" in seen


def test_without_a_survey_store_the_prompt_has_no_self_assessment(tmp_path: Path) -> None:
    path = tmp_path / "memory.db"
    agent = build_tutor_agent(
        Settings(llm_model="mock"), MemoryStore(path), LearningStore(path), None, None
    )

    assert SURVEY_HEADING not in _seen_instructions(agent)


def test_a_broken_survey_read_only_drops_the_self_assessment(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    agent, store = _agent(tmp_path)
    _rated(store, "数学二", {"极限与连续": 1})

    def broken(self: SurveyStore) -> dict[str, Any]:
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr(SurveyStore, "answers", broken)

    seen = _seen_instructions(agent)

    assert SURVEY_HEADING not in seen
    assert "学习情况" in seen


def test_the_profile_wording_tells_the_model_to_trust_the_records() -> None:
    assert "以做题记录为准" in build_instructions(
        web=False, vision=False, memory=False, learning=True
    )
    assert "以做题记录为准" not in build_instructions(
        web=False, vision=False, memory=True, learning=False
    )
