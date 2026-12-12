"""真题工具：exam_stats 与 search_questions 的输出（数字只来自库、有长度上限、无结果有措辞）。"""

from pathlib import Path
from typing import Any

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
from asktolearn.bank.models import Attempt, ImportedPaper, ImportedQuestion, ImportedSection
from asktolearn.bank.store import BankStore
from asktolearn.bank.text import NO_BANK, SEARCH_MAX_CHARS
from asktolearn.config import Settings
from asktolearn.services.learning import LearningStore


def _question(
    number: int,
    *,
    kind: str = "choice",
    stem: str | None = None,
    options: tuple[str, ...] = ("1", "2", "3", "4"),
    choices: list[int] | None = None,
    score: float = 4.0,
    topic: str = "加法",
    tags: tuple[str, ...] = ("加法", "数学二"),
    source: str | None = "fixture",
) -> ImportedQuestion:
    return ImportedQuestion(
        number=number,
        kind=kind,
        stem=stem or f"第 {number} 题：1+1 等于几？",
        options=options,
        answer={"choices": choices or [1]} if kind == "choice" else {"text": "参考答案"},
        score=score,
        topic=topic,
        tags=tags,
        source=source,
        explanation="解析：两边相等。",
        verify="ok",
    )


def _paper(subject: str, year: int, questions: list[ImportedQuestion]) -> ImportedPaper:
    return ImportedPaper(
        subject=subject,
        year=year,
        title=f"{year} {subject}",
        score_total=sum(question.score or 0 for question in questions),
        duration_min=180,
        source="fixture",
        sections=(
            ImportedSection(
                title="一、选择题",
                kind="choice",
                score=sum(question.score or 0 for question in questions),
                questions=tuple(questions),
            ),
        ),
    )


def _seed(store: BankStore) -> None:
    store.save_paper(
        _paper(
            "math2",
            2016,
            [
                _question(1),
                _question(2, kind="solution", options=(), choices=[], score=10.0, topic="证明"),
            ],
        )
    )
    store.save_paper(
        _paper("math2", 2017, [_question(1, choices=[2], topic="极限", tags=("极限", "数学二"))])
    )
    store.save_paper(_paper("politics", 2017, [_question(3, topic="多选", tags=("多选", "政治"))]))


def _agent(tmp_path: Path) -> TutorAgent:
    store = BankStore(tmp_path / "bank.db", tmp_path / "bank-assets", tmp_path / "report.json")
    _seed(store)
    return build_tutor_agent(Settings(llm_model="mock"), bank=store)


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
        agent.run_sync("你好")
    (result,) = results
    return str(result)


def test_stats_come_from_the_bank_with_the_sample_size(tmp_path: Path) -> None:
    text = _run(_agent(tmp_path), "exam_stats", {"subject": "math2", "by": "year"})

    assert "数学二真题统计（按年份）" in text
    assert "样本 2 份试卷、3 题" in text
    assert "题库里有卷的年份：2016、2017" in text
    assert "合计 3 题、18 分（选择题 2、文本题 1）" in text
    assert "2017：1 题、4 分" in text
    assert "只能描述" not in text


def test_a_single_paper_is_only_described(tmp_path: Path) -> None:
    text = _run(_agent(tmp_path), "exam_stats", {"subject": "math2", "since": 2017})

    assert "样本只有 1 份试卷" in text
    assert "不要据此下规律结论" in text


def test_the_answer_distribution_is_described_not_a_recipe(tmp_path: Path) -> None:
    text = _run(_agent(tmp_path), "exam_stats", {"subject": "math2", "by": "answer"})

    assert "- B：1 题" in text and "- C：1 题" in text
    assert "- 文本：" not in text  # 文本题不是选项，不进答案分布
    assert "不能用来猜答案" in text


def test_stats_for_a_subject_with_no_question_says_so(tmp_path: Path) -> None:
    text = _run(_agent(tmp_path), "exam_stats", {"subject": "cs408"})

    assert "题库里没有符合条件的计算机408真题" in text
    assert "不要编造统计数字" in text


def test_a_filtered_topic_is_named_in_the_output(tmp_path: Path) -> None:
    text = _run(_agent(tmp_path), "exam_stats", {"subject": "math2", "topic": "极限"})

    assert "考点 极限" in text
    assert "样本 1 份试卷、1 题" in text


def test_search_returns_the_question_with_its_answer_and_source(tmp_path: Path) -> None:
    text = _run(_agent(tmp_path), "search_questions", {"subject": "math2", "limit": 2})

    assert "共 3 道符合，列出 2 道" in text
    assert "[math2-2016-1] 2016 数学二 第 1 题 · choice · 4 分 · 考点：加法" in text
    assert "参考答案：B（两个来源一致）" in text
    assert "解析：解析：两边相等。" in text
    assert "来源：fixture" in text


def test_search_matches_a_tag_as_a_topic(tmp_path: Path) -> None:
    # 模型会按「高数」「马原」这类大类问，标签里有它们。
    store = BankStore(tmp_path / "bank.db", tmp_path / "bank-assets")
    store.save_paper(_paper("math2", 2016, [_question(1, tags=("极限", "高数", "数学二"))]))
    agent = build_tutor_agent(Settings(llm_model="mock"), bank=store)

    text = _run(agent, "search_questions", {"topic": "高数"})

    assert "[math2-2016-1]" in text


def test_search_without_a_match_suggests_a_self_made_question(tmp_path: Path) -> None:
    text = _run(_agent(tmp_path), "search_questions", {"query": "没有这句话"})

    assert "题库里没有符合条件的真题" in text
    assert "自编" in text


def test_search_stays_within_its_length_budget(tmp_path: Path) -> None:
    store = BankStore(tmp_path / "bank.db", tmp_path / "bank-assets")
    long_stem = "长题干" * 2000
    options = tuple("选项" * 20 for _ in range(5))
    store.save_paper(
        _paper(
            "math2",
            2016,
            [
                _question(number, stem=long_stem, options=options, choices=[1])
                for number in range(1, 11)
            ],
        )
    )
    agent = build_tutor_agent(Settings(llm_model="mock"), bank=store)

    text = _run(agent, "search_questions", {"subject": "math2", "limit": 10})

    assert len(text) <= SEARCH_MAX_CHARS
    assert text.endswith("…")


def test_an_unimported_bank_is_explained_not_raised(tmp_path: Path) -> None:
    agent = build_tutor_agent(
        Settings(llm_model="mock"),
        bank=BankStore(tmp_path / "bank.db", tmp_path / "bank-assets"),
    )

    assert _run(agent, "exam_stats", {"subject": "math2"}) == NO_BANK
    assert _run(agent, "search_questions", {}) == NO_BANK


def test_answer_history_preserves_partial_multiple_choice_selections(tmp_path: Path) -> None:
    store = BankStore(tmp_path / "bank.db", tmp_path / "bank-assets")
    questions = [
        _question(
            number,
            choices=[1, 2],
            topic="rwnd",
            tags=("rwnd", "网络原理"),
            options=("发送方", "接收窗口", "可用空间", "拥塞窗口"),
        )
        for number in (1, 2)
    ]
    store.save_paper(_paper("math2", 2016, questions))
    for number in (1, 2):
        store.save_attempt(
            Attempt(
                id=f"rwnd-attempt-{number}",
                question_id=f"math2-2016-{number}",
                mode="practice",
                choice=[1],
                text=None,
                image_path=None,
                elapsed_ms=7000 + number * 1000,
                viewed_answer=False,
                correct=False,
                score=None,
                max_score=4,
                grade=None,
                created_at=f"2026-12-12T10:0{number}:00+00:00",
            )
        )
    learning = LearningStore(tmp_path / "memory.db")
    for number in (1, 2):
        learning.record_quiz(
            f"bank:rwnd-attempt-{number}", "rwnd", False, elapsed_ms=7000 + number * 1000
        )
    agent = build_tutor_agent(Settings(llm_model="mock"), learning=learning, bank=store)

    result = _run(agent, "answer_history", {"concept": "rwnd"})

    assert "记录中共 2 次作答，其中答错 2 次" in result
    assert result.count("所选 B「接收窗口」") == 2
    assert result.count("正确选项 B「接收窗口」、C「可用空间」") == 2
    assert "用时 8 秒" in result
    assert "用时 9 秒" in result


def test_the_bank_tools_need_a_bank(tmp_path: Path) -> None:
    names: list[set[str]] = []

    def reply(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        names.append({tool.name for tool in info.function_tools})
        return ModelResponse(parts=[TextPart("好")])

    agent = build_tutor_agent(Settings(llm_model="mock"))
    with agent.override(model=FunctionModel(reply)):
        agent.run_sync("你好")

    assert not {"exam_stats", "search_questions", "ask_bank_question"} & names[0]
