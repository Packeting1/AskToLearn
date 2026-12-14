"""记忆和画像的工具（remember 的类别与改写、forget、set_profile），以及学习情况的注入。"""

import sqlite3
from pathlib import Path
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

from asktolearn.agents.context import TutorAgent
from asktolearn.agents.tutor import build_tutor_agent
from asktolearn.config import Settings
from asktolearn.services.learning import LearningStore, QuizSnapshot
from asktolearn.services.memory import MemoryStore
from asktolearn.services.notebook import NotebookStore


def _stores(tmp_path: Path) -> tuple[MemoryStore, LearningStore]:
    path = tmp_path / "memory.db"
    return MemoryStore(path), LearningStore(path)


def _agent(tmp_path: Path) -> TutorAgent:
    memory, learning = _stores(tmp_path)
    return build_tutor_agent(Settings(llm_model="mock", memory_enabled=True), memory, learning)


def _calling(tool: str, args: dict[str, Any], results: list[Any]) -> FunctionModel:
    """调用一次 `tool`，把拿到的工具结果记下来，然后收尾。"""

    def reply(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        last = messages[-1]
        answers = (
            [part.content for part in last.parts if isinstance(part, ToolReturnPart)]
            if isinstance(last, ModelRequest)
            else []
        )
        if answers:
            results.extend(answers)
            return ModelResponse(parts=[TextPart("好")])
        return ModelResponse(parts=[ToolCallPart(tool, args)])

    return FunctionModel(reply)


def _run(agent: TutorAgent, tool: str, args: dict[str, Any]) -> list[Any]:
    results: list[Any] = []
    with agent.override(model=_calling(tool, args, results)):
        agent.run_sync("你好")
    return results


def test_answer_history_reports_each_choice_and_elapsed_time_without_a_bank(
    tmp_path: Path,
) -> None:
    path = tmp_path / "memory.db"
    memory = MemoryStore(path)
    learning = LearningStore(path)
    learning.record_quiz(
        "rwnd-1",
        "rwnd",
        False,
        elapsed_ms=8200,
        snapshot=QuizSnapshot(
            "窗口大小怎么算？", ["发送窗口", "接收窗口", "拥塞窗口"], 1, 0, "rwnd"
        ),
    )
    learning.record_quiz(
        "rwnd-2",
        "rwnd",
        False,
        elapsed_ms=6100,
        snapshot=QuizSnapshot("rwnd 由谁通告？", ["发送方", "接收方"], 1, 0, "rwnd"),
    )
    agent = build_tutor_agent(Settings(llm_model="mock", memory_enabled=True), memory, learning)

    result = _run(agent, "answer_history", {"concept": "rwnd"})

    assert "记录中共 2 次作答，其中答错 2 次" in result[0]
    assert "答错" in result[0]
    assert "A「发送窗口」" in result[0]
    assert "用时 8.2 秒" in result[0]
    assert "用时 6.1 秒" in result[0]


def test_search_notebook_returns_the_saved_original_and_annotation(tmp_path: Path) -> None:
    path = tmp_path / "memory.db"
    memory = MemoryStore(path)
    notebook = NotebookStore(path)
    notebook.add("rwnd 是接收方通告的可用窗口。", "复习时注意和 cwnd 区分", title="流量控制")
    agent = build_tutor_agent(
        Settings(llm_model="mock", memory_enabled=True),
        memory,
        LearningStore(path),
        notebook=notebook,
    )

    result = _run(agent, "search_notebook", {"query": "rwnd"})

    assert "收藏 #1" in result[0]
    assert "流量控制" in result[0]
    assert "复习时注意和 cwnd 区分" in result[0]
    assert "rwnd 是接收方通告的可用窗口。" in result[0]


def test_answer_history_is_available_without_an_imported_question_bank(tmp_path: Path) -> None:
    memory, learning = _stores(tmp_path)
    agent = build_tutor_agent(Settings(llm_model="mock", memory_enabled=True), memory, learning)
    names: list[set[str]] = []

    def reply(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        names.append({tool.name for tool in info.function_tools})
        return ModelResponse(parts=[TextPart("好")])

    with agent.override(model=FunctionModel(reply)):
        agent.run_sync("你好")

    assert "answer_history" in names[0]


def test_remember_stores_the_kind(tmp_path: Path) -> None:
    agent = _agent(tmp_path)

    _run(agent, "remember", {"text": "总漏掉定义域", "kind": "habit"})

    (note,) = _stores(tmp_path)[0].list_notes()
    assert (note.text, note.kind) == ("总漏掉定义域", "habit")


def test_remember_with_replaces_rewrites_the_old_note(tmp_path: Path) -> None:
    memory, _ = _stores(tmp_path)
    old = memory.add_note("目标院校：甲大学")
    agent = _agent(tmp_path)

    _run(agent, "remember", {"text": "目标院校：乙大学", "replaces": old.id})

    assert [(n.id, n.text) for n in memory.list_notes()] == [(old.id, "目标院校：乙大学")]


def test_an_unknown_kind_makes_the_model_retry(tmp_path: Path) -> None:
    agent = _agent(tmp_path)

    results = _run(agent, "remember", {"text": "总漏符号", "kind": "mood"})

    assert results
    assert _stores(tmp_path)[0].list_notes() == []


def test_forget_deletes_a_note_by_id(tmp_path: Path) -> None:
    memory, _ = _stores(tmp_path)
    note = memory.add_note("已经不成立的事")

    results = _run(_agent(tmp_path), "forget", {"id": note.id})

    assert memory.list_notes() == []
    assert results == ["已经忘掉。"]


def test_forgetting_a_missing_id_says_so(tmp_path: Path) -> None:
    assert _run(_agent(tmp_path), "forget", {"id": 99}) == ["没有编号为 99 的记忆。"]


def test_a_failed_forget_does_not_fail_the_chat(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    agent = _agent(tmp_path)

    def broken(self: MemoryStore, note_id: int) -> bool:
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr(MemoryStore, "delete_note", broken)

    assert _run(agent, "forget", {"id": 1}) == ["这次没能删除，请继续回答。"]


def test_set_profile_writes_the_profile_item(tmp_path: Path) -> None:
    results = _run(_agent(tmp_path), "set_profile", {"key": "stage", "value": "强化"})

    assert results == ["已记下：当前阶段：强化"]
    values = {item.key: item.value for item in _stores(tmp_path)[1].profile()}
    assert values["stage"] == "强化"


def test_set_profile_with_an_unknown_key_makes_the_model_retry(tmp_path: Path) -> None:
    results = _run(_agent(tmp_path), "set_profile", {"key": "nickname", "value": "小明"})

    assert results
    assert all(item.value is None for item in _stores(tmp_path)[1].profile())


def test_the_learning_summary_reaches_the_prompt(tmp_path: Path) -> None:
    _, learning = _stores(tmp_path)
    learning.set_profile("goal", "考上本校")
    learning.record_quiz("t1", "重要极限", False)
    agent = _agent(tmp_path)
    seen: list[str] = []

    def reply(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        seen.append(info.instructions or "")
        return ModelResponse(parts=[TextPart("好")])

    with agent.override(model=FunctionModel(reply)):
        agent.run_sync("你好")

    assert "考上本校" in seen[0]
    assert "重要极限" in seen[0]


def test_a_learning_read_failure_does_not_drop_the_chat(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    memory, learning = _stores(tmp_path)

    def broken(*args: object, **kwargs: object) -> object:
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr(learning, "weak", broken)
    monkeypatch.setattr(learning, "profile", broken)
    agent = build_tutor_agent(Settings(llm_model="mock", memory_enabled=True), memory, learning)

    def reply(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        return ModelResponse(parts=[TextPart("照常回答")])

    with agent.override(model=FunctionModel(reply)):
        assert agent.run_sync("你好").output == "照常回答"


def test_only_the_tools_that_have_their_store_are_registered(tmp_path: Path) -> None:
    memory, learning = _stores(tmp_path)
    names: dict[str, set[str]] = {}

    def reply(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        names["seen"] = {tool.name for tool in info.function_tools}
        return ModelResponse(parts=[TextPart("好")])

    for label, args in {
        "none": (None, None),
        "memory": (memory, None),
        "both": (memory, learning),
    }.items():
        agent = build_tutor_agent(Settings(llm_model="mock"), *args)
        with agent.override(model=FunctionModel(reply)):
            agent.run_sync("你好")
        names[label] = names["seen"]

    assert not {"remember", "forget", "set_profile"} & names["none"]
    assert {"remember", "forget"} <= names["memory"]
    assert "set_profile" not in names["memory"]
    assert {"remember", "forget", "set_profile"} <= names["both"]


def test_coach_retains_multiple_choice_and_rolls_up_evidence(tmp_path: Path) -> None:
    import json
    from datetime import UTC, datetime

    from asktolearn.services.plan import PlanStore

    memory, learning = _stores(tmp_path)
    plan = PlanStore(tmp_path / "memory.db")
    item = plan.add("2025-12-14", "检查窗口")
    for i in [1, 2]:
        learning.record_quiz(
            f"bank:choice{i}",
            "rwnd",
            False,
            1000 * i,
            at=datetime(2026, 12, i, tzinfo=UTC),
            bank_snapshot=("question", "选择窗口", ("rwnd", "cwnd", "其他"), [0], (1, 2)),
        )
    agent = build_tutor_agent(Settings(llm_model="mock"), memory, learning, plan)
    params = {"concept": "rwnd"}
    page = _run(agent, "answer_history", {**params, "source": "bank", "limit": 1, "offset": 1})[0]
    assert "choice1" in page and "choice2" not in page and "A「rwnd」" in page
    report = json.loads(_run(agent, "analyze_mistakes", params)[0])
    patterns = {r["现象"]: r["次数"] for r in report["观察到的现象"]}
    assert patterns["多选只选一项"] == patterns["误选 rwnd"] == 2
    mastery = json.loads(_run(agent, "get_concept_mastery", params)[0])
    assert mastery["保留记录"]["中位秒"] == 1.5
    periods = json.loads(
        _run(agent, "compare_performance", {**params, "days": 1, "until": "2026-12-02"})[0]
    )
    assert periods["2026-12-01至2026-12-01"]["作答数"] == 1
    assert (
        "0/2" in _run(agent, "check_prerequisites", {"concept": "TCP", "candidates": ["rwnd"]})[0]
    )
    assert "到期总数" in _run(agent, "get_review_queue", {})[0]
    assert "检查窗口" in _run(agent, "optimize_study_plan", {"minutes": 5})[0]
    assert plan.get(item.id) == item
    learning.clear_categories({"learning"})
    assert not learning.bank_snapshots(["bank:choice1"])


def test_coach_memory_requires_real_evidence_and_drops_obsolete_state(tmp_path: Path) -> None:
    memory, learning = _stores(tmp_path)
    agent = _agent(tmp_path)
    assert "窗口多大" in _run(agent, "get_unresolved_questions", {"question": "窗口多大"})[0]
    note = memory.active_notes()[0]
    args = {"note_id": note.id, "status": "resolved", "evidence_ids": ["a"]}
    assert "不存在" in _run(agent, "manage_learning_memory", args)[0]
    learning.record_quiz("a", "窗口", True)
    assert "resolved" in _run(agent, "manage_learning_memory", args)[0]
    assert not memory.active_notes() and memory.list_notes()
    memory.add_note("为什么变化", "confusion", note.id)
    assert memory.active_notes()[0].text == "为什么变化"


def test_coach_reads_real_drill_rounds(tmp_path: Path) -> None:
    from asktolearn.services.drills import Answer, Drill, Exercise, Feedback, Round

    _, learning = _stores(tmp_path)
    exercise = Exercise(
        question="选哪项",
        options=["甲", "乙"],
        answer=1,
        explanation="解释",
        concept="窗口",
        hints=["提示1", "提示2"],
    )
    drill = Drill(topic="窗口", source="自选", rounds=[Round(exercise=exercise)])
    assert learning.save_drill(drill)
    drill.rounds[0].attempt = Answer(
        choice=0, elapsed_ms=5000, changes=1, level=1, confidence="sure"
    )
    drill.version = 1
    assert learning.save_drill(drill)
    drill.rounds[0].reasoning = "我认为是发送端"
    drill.rounds[0].feedback = Feedback(pattern="概念混淆", feedback="观察通知方")
    drill.version = 2
    assert learning.save_drill(drill)
    for name in ["get_drill_history", "get_teaching_history"]:
        result = _run(_agent(tmp_path), name, {"concept": "窗口"})[0]
        assert "我认为是发送端" in result and "观察通知方" in result


@pytest.mark.parametrize(
    ("name", "args", "instruction"),
    [
        ("evaluate_explanation", {"concept": "窗口", "explanation": "由接收方通告"}, "验证追问"),
        ("check_solution_steps", {"problem": "1+1", "steps": "答案为3"}, "第一处"),
        ("generate_contrast", {"left": "rwnd", "right": "cwnd"}, "最小反例"),
    ],
)
def test_reflection_tools(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    name: str,
    args: dict[str, str],
    instruction: str,
) -> None:
    from asktolearn.agents.context import ClientContext, ViewState
    from asktolearn.services import llm

    async def review(model: object, *, instructions: str, prompt: str, max_wait: int) -> str:
        assert instruction in instructions and all(value in prompt for value in args.values())
        return "完成复核"

    monkeypatch.setattr(llm, "run_once", review)
    agent = _agent(tmp_path)
    assert _run(agent, name, args) == ["完成复核"]
    results: list[Any] = []
    with agent.override(model=_calling(name, args, results)):
        agent.run_sync("看看", deps=ClientContext(view=ViewState(screen="exam")))
    assert "考试中" in results[0]


def test_exam_coach_only_uses_submitted_exams(tmp_path: Path) -> None:
    import json

    from asktolearn.bank.store import BankStore

    from .test_bank_exams import start_politics_exam

    bank = BankStore(tmp_path / "bank.db", tmp_path / "bank-assets")
    agent = build_tutor_agent(Settings(llm_model="mock"), bank=bank)
    assert "没有导入" in _run(agent, "get_exam_history", {})[0]
    client, exam = start_politics_exam(tmp_path)
    args = {"exam_id": exam["id"]}
    assert _run(agent, "get_exam_history", {}) == ["[]"]
    assert "未找到" in _run(agent, "analyze_exam_loss", args)[0]
    url = f"/bank/exams/{exam['id']}"
    assert (
        client.put(
            url + "/answers", json={"question_id": "politics-2020-3", "choice": [0]}
        ).status_code
        == 200
    )
    assert client.post(url + "/submit").status_code == 200
    assert (
        json.loads(_run(agent, "get_exam_history", {"subject": "politics"})[0])[0]["id"]
        == exam["id"]
    )
    result = json.loads(_run(agent, "analyze_exam_loss", {**args, "offset": 2, "limit": 1})[0])
    assert result["全卷已知失分"] == {"未作答": 12, "multiple": 2}
    assert len(result["逐题"]) == 1 and result["逐题"][0]["失分"] == 2
