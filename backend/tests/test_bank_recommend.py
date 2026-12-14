"""按掌握度挑真题：薄弱 / 到期考点 → 没做对的题；没记录时退回随机并标明 fallback。"""

import random
from pathlib import Path
from typing import Any, cast

from fastapi.testclient import TestClient
from pydantic_ai.messages import (
    ModelMessage,
    ModelRequest,
    ModelResponse,
    TextPart,
    ToolCallPart,
    ToolReturnPart,
)
from pydantic_ai.models.function import AgentInfo, FunctionModel

from asktolearn.agents.context import TutorAgent
from asktolearn.agents.tutor import build_tutor_agent
from asktolearn.app import create_app
from asktolearn.bank.models import Attempt, ImportedPaper, ImportedQuestion, ImportedSection
from asktolearn.bank.recommend import recommend
from asktolearn.bank.store import BankStore
from asktolearn.config import OFFLINE_MODEL, Settings
from asktolearn.runtime import Services
from asktolearn.services.learning import LearningStore

SHARED = "定积分计算"


def _question(number: int, topic: str, *, kind: str = "choice") -> ImportedQuestion:
    if kind == "choice":
        return ImportedQuestion(
            number=number,
            kind="choice",
            stem=f"第 {number} 题：{topic}",
            options=("甲", "乙"),
            answer={"choices": [0]},
            score=2.0,
            topic=topic,
        )
    # 文本题没有选项，推荐里不能出（ask_bank_question 只出选择题）。
    return ImportedQuestion(
        number=number, kind="solution", stem=f"第 {number} 题：{topic}", answer={"text": "略"}
    )


def _seed(tmp_path: Path) -> BankStore:
    store = BankStore(tmp_path / "bank.db", tmp_path / "assets", tmp_path / "report.json")
    store.save_paper(
        ImportedPaper(
            subject="math2",
            year=2016,
            title="2016 数学二",
            score_total=8.0,
            duration_min=180,
            source="fixture",
            sections=(
                ImportedSection(
                    title="一、选择题",
                    kind="choice",
                    score=8.0,
                    questions=(
                        _question(1, SHARED),
                        _question(2, "定积分的计算"),
                        _question(3, "极限计算"),
                        _question(4, "证明", kind="solution"),
                    ),
                ),
            ),
        )
    )
    return store


def _answered(store: BankStore, question_id: str, *, correct: bool) -> None:
    """记一次作答：推荐只看 `attempts` 里这道题最近一次的对错。"""
    store.save_attempt(
        Attempt(
            id=f"a-{question_id}",
            question_id=question_id,
            mode="practice",
            choice=[0],
            text=None,
            image_path=None,
            elapsed_ms=None,
            viewed_answer=False,
            correct=correct,
            score=None,
            max_score=2.0,
            grade=None,
            created_at="2026-03-01T08:00:00+00:00",
        )
    )


def _client(tmp_path: Path, **overrides: object) -> TestClient:
    _seed(tmp_path)
    settings = Settings(
        llm_model=OFFLINE_MODEL,
        memory_enabled=True,
        memory_path=tmp_path / "memory.db",
        bank_path=tmp_path / "bank.db",
        bank_assets=tmp_path / "assets",
        bank_report=tmp_path / "report.json",
        **overrides,  # type: ignore[arg-type]
    )
    return TestClient(create_app(settings))


def _learning(client: TestClient) -> LearningStore:
    services = cast(Services, client.app.state.services)  # type: ignore[attr-defined]
    assert services.learning is not None
    return services.learning


def test_without_records_it_falls_back_and_says_so(tmp_path: Path) -> None:
    client = _client(tmp_path)

    body = client.get("/bank/recommend", params={"subject": "math2"}).json()

    assert body["fallback"] is True
    assert body["topics"] == []
    # 三道选择题 + 一道文本题：练习页都能做（出不了的是聊天里的 ask_bank_question）。
    assert len(body["questions"]) == 4


def test_weak_topics_come_first_and_are_named(tmp_path: Path) -> None:
    client = _client(tmp_path)
    # 学习记录里的概念名就是作答时的考点，写法不同也要对上题目的归并键。
    _learning(client).record_quiz("c1", "定积分的计算", False)
    _answered(BankStore(tmp_path / "bank.db", tmp_path / "assets"), "math2-2016-1", correct=False)

    body = client.get("/bank/recommend", params={"subject": "math2"}).json()

    assert body["fallback"] is False
    assert body["topics"] == [SHARED]
    # 薄弱考点下做错的题排最前。
    assert [question["id"] for question in body["questions"]][0] == "math2-2016-1"


def test_answered_right_questions_are_left_out(tmp_path: Path) -> None:
    client = _client(tmp_path)
    store = BankStore(tmp_path / "bank.db", tmp_path / "assets")
    _learning(client).record_quiz("c1", SHARED, True)
    _answered(store, "math2-2016-1", correct=True)
    _answered(store, "math2-2016-2", correct=True)

    body = client.get("/bank/recommend", params={"subject": "math2"}).json()

    # 两道做对的同考点题不再推；剩下没做过的还在。
    ids = {question["id"] for question in body["questions"]}
    assert ids == {"math2-2016-3", "math2-2016-4"}


def test_everything_answered_right_still_returns_questions(tmp_path: Path) -> None:
    client = _client(tmp_path)
    store = BankStore(tmp_path / "bank.db", tmp_path / "assets")
    for number in (1, 2, 3, 4):
        _answered(store, f"math2-2016-{number}", correct=True)

    body = client.get("/bank/recommend", params={"subject": "math2"}).json()

    # 全做对了也不返回空：宁可重做。
    assert len(body["questions"]) == 4


def test_exclude_skips_the_question_just_shown(tmp_path: Path) -> None:
    client = _client(tmp_path)

    body = client.get(
        "/bank/recommend", params=[("subject", "math2"), ("exclude", "math2-2016-1")]
    ).json()

    assert "math2-2016-1" not in [question["id"] for question in body["questions"]]


def test_a_subject_without_questions_is_empty_not_an_error(tmp_path: Path) -> None:
    client = _client(tmp_path)

    body = client.get("/bank/recommend", params={"subject": "politics"}).json()

    assert body == {"questions": [], "topics": [], "fallback": True}


def test_recommend_is_404_without_a_bank(tmp_path: Path) -> None:
    empty = TestClient(
        create_app(Settings(llm_model=OFFLINE_MODEL, bank_path=tmp_path / "missing.db"))
    )

    assert empty.get("/bank/recommend", params={"subject": "math2"}).status_code == 404


def test_the_pure_function_puts_the_weak_topic_first(tmp_path: Path) -> None:
    store = _seed(tmp_path)
    _answered(store, "math2-2016-1", correct=False)

    result = recommend(
        store, ["定积分的计算"], subject="math2", limit=3, askable=True, rng=random.Random(0)
    )

    assert result.fallback is False
    assert result.topics == [SHARED]
    assert result.questions[0].id == "math2-2016-1"
    # 文本题在这里出不了。
    assert "math2-2016-4" not in [question.id for question in result.questions]


def _agent(tmp_path: Path, *, learning: bool) -> TutorAgent:
    store = _seed(tmp_path)
    return build_tutor_agent(
        Settings(llm_model="mock"),
        learning=LearningStore(tmp_path / "memory.db") if learning else None,
        bank=store,
    )


def _run(agent: TutorAgent, tool: str, args: dict[str, Any]) -> str:
    results: list[Any] = []

    def reply(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        last = messages[-1]
        returns = (
            [part.content for part in last.parts if isinstance(part, ToolReturnPart)]
            if isinstance(last, ModelRequest)
            else []
        )
        if returns:
            results.extend(returns)
            return ModelResponse(parts=[TextPart("好")])
        return ModelResponse(parts=[ToolCallPart(tool, args)])

    with agent.override(model=FunctionModel(reply)):
        agent.run_sync("来道题练练")
    (result,) = results
    return str(result)


def test_the_agent_can_pick_weak_questions(tmp_path: Path) -> None:
    agent = _agent(tmp_path, learning=True)
    LearningStore(tmp_path / "memory.db").record_quiz("c1", "定积分的计算", False)
    _answered(BankStore(tmp_path / "bank.db", tmp_path / "assets"), "math2-2016-1", correct=False)

    text = _run(agent, "pick_weak_questions", {"subject": "math2", "limit": 2})

    assert "按学生的薄弱和到期考点挑的，考点：定积分计算" in text
    assert "ask_bank_question" in text
    assert "math2-2016-1" in text
    # 一道题的完整信息够模型按题号出题。
    assert "2016 数学二 第 1 题" in text


def test_the_agent_tool_says_when_it_is_only_random(tmp_path: Path) -> None:
    text = _run(_agent(tmp_path, learning=True), "pick_weak_questions", {"subject": "math2"})

    assert "还没有足够的做题记录" in text


def test_purpose_filters_and_priority(tmp_path: Path) -> None:
    bank = _seed(tmp_path)
    _answered(bank, "math2-2016-1", correct=False)
    opts = [SHARED, "定积分的计算"]
    for purpose, number in [
        ("diagnostic", 2),
        ("transfer", 2),
        ("reinforcement", 1),
        ("retention", 1),
    ]:
        result = recommend(bank, opts, purpose=purpose, askable=True, limit=1)
        assert result.questions[0].id == f"math2-2016-{number}"
    fresh = recommend(bank, opts, exclude_seen=True, exclude=["math2-2016-3"], askable=True)
    assert [q.id for q in fresh.questions] == ["math2-2016-2"]
