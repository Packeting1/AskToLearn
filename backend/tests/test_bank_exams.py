"""模拟考试：组卷（真题卷 / 仿真卷）、考场生命周期、答案隔离、超时、批改和导出。"""

import base64
import dataclasses
import json
import sqlite3
import zipfile
from io import BytesIO
from pathlib import Path
from typing import Any, cast

from fastapi.testclient import TestClient
from pydantic_ai import Agent
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart, ToolCallPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from asktolearn.app import create_app
from asktolearn.bank.exams import PoolQuestion, assemble_simulated
from asktolearn.bank.models import ImportedPaper, ImportedQuestion, ImportedSection
from asktolearn.bank.store import BankStore
from asktolearn.config import OFFLINE_MODEL, Settings
from asktolearn.services import fsrs
from asktolearn.services.learning import LearningStore

ANALYSIS_ANSWER = "材料体现了实践是认识的基础"
MARKER = "【学生作答】"

RUBRIC: dict[str, Any] = {
    "steps": [
        {"title": "点出原理", "max": 4, "criteria": "写出实践是认识的基础"},
        {"title": "结合材料", "max": 4, "criteria": "用材料说明"},
        {"title": "结论", "max": 2, "criteria": "收住结论"},
    ],
    "notes": "同义改写同样给分",
}

GRADED: dict[str, Any] = {
    "steps": [
        {"number": 1, "verdict": "hit", "comment": "原理对"},
        {"number": 2, "verdict": "hit", "comment": "材料用上了"},
        {"number": 3, "verdict": "miss", "comment": "没写结论"},
    ],
    "comments": [],
    "errors": [{"type": "method", "evidence": "最后没有收束"}],
    "summary": "原理和材料都对，结论缺一句。",
}

# 得分率 0.5–0.8：hit + partial + miss。
GRADED_HARD: dict[str, Any] = {
    "steps": [
        {"number": 1, "verdict": "hit", "comment": "原理对"},
        {"number": 2, "verdict": "partial", "comment": "材料用了一半"},
        {"number": 3, "verdict": "miss", "comment": "没写结论"},
    ],
    "comments": [],
    "errors": [],
    "summary": "原理对，材料只用了半句。",
}

# 得分率低于 0.5：一个采分点都没踩到。
GRADED_ALL_MISS: dict[str, Any] = {
    "steps": [
        {"number": 1, "verdict": "miss", "comment": "没写原理"},
        {"number": 2, "verdict": "miss", "comment": "没结合材料"},
        {"number": 3, "verdict": "miss", "comment": "没写结论"},
    ],
    "comments": [],
    "errors": [{"type": "concept", "evidence": "原理写错了"}],
    "summary": "没踩到采分点。",
}


def _question(
    number: int,
    kind: str,
    *,
    score: float = 5.0,
    topic: str = "极限",
    answer: dict[str, Any] | None = None,
    options: tuple[str, ...] = (),
    tags: tuple[str, ...] = (),
    verify: str = "single_source",
) -> ImportedQuestion:
    return ImportedQuestion(
        number=number,
        kind=kind,
        stem=f"第 {number} 题题干",
        options=options,
        answer=answer or {},
        score=score,
        topic=topic,
        tags=tags or (topic,),
        verify=verify,
    )


def _single(number: int, score: float, topic: str, *, choices: tuple[int, ...] = (0,)) -> Any:
    return _question(
        number,
        "single",
        score=score,
        topic=topic,
        options=("甲", "乙", "丙", "丁"),
        answer={"choices": list(choices)},
        tags=(topic, "政治"),
    )


def _paper(subject: str, year: int, sections: tuple[ImportedSection, ...]) -> ImportedPaper:
    return ImportedPaper(
        subject=subject,
        year=year,
        title=f"{year} {subject}",
        score_total=sum(section.score or 0 for section in sections),
        duration_min=180,
        source="fixture",
        sections=sections,
    )


def _section(
    title: str,
    kind: str,
    questions: tuple[ImportedQuestion, ...],
    *,
    material: str | None = None,
) -> ImportedSection:
    return ImportedSection(
        title=title,
        kind=kind,
        score=sum(question.score or 0 for question in questions),
        material=material,
        questions=questions,
    )


def _politics(year: int) -> ImportedPaper:
    return _paper(
        "politics",
        year,
        (
            _section("一、单选", "single", (_single(1, 1.0, "马原"), _single(2, 1.0, "近代史"))),
            _section(
                "二、多选",
                "multiple",
                (
                    _question(
                        3,
                        "multiple",
                        score=2.0,
                        topic="毛中特",
                        options=("甲", "乙", "丙", "丁"),
                        answer={"choices": [0, 2]},
                    ),
                ),
            ),
            _section(
                "三、分析",
                "analysis",
                (
                    _question(
                        4,
                        "analysis",
                        score=10.0,
                        topic="史纲",
                        answer={"text": ANALYSIS_ANSWER},
                    ),
                ),
            ),
        ),
    )


def _math2(year: int) -> ImportedPaper:
    limit, derivative = ("极限", "导数") if year == 2020 else ("级数", "微分方程")
    return _paper(
        "math2",
        year,
        (
            _section(
                "一、选择",
                "choice",
                (
                    _question(
                        1,
                        "choice",
                        topic=limit,
                        options=("1", "2", "3", "4"),
                        answer={"choices": [1]},
                    ),
                    _question(
                        2,
                        "choice",
                        topic=derivative,
                        options=("1", "2", "3", "4"),
                        answer={"choices": [2]},
                    ),
                ),
            ),
            _section(
                "二、填空",
                "fill",
                (_question(3, "fill", topic=limit, answer={"text": "1"}),),
            ),
            _section(
                "三、解答",
                "solution",
                (
                    _question(
                        4,
                        "solution",
                        score=12.0,
                        topic="定积分",
                        answer={"text": "用换元法算得 2"},
                    ),
                ),
            ),
        ),
    )


def _english2(year: int) -> ImportedPaper:
    return _paper(
        "english2",
        year,
        (
            _section(
                "完形",
                "cloze",
                tuple(
                    _question(
                        number,
                        "cloze",
                        score=0.5,
                        topic="完形",
                        options=("a", "b", "c", "d"),
                        answer={"choices": [0]},
                    )
                    for number in (1, 2, 3)
                ),
                material="Passage {{1}} and {{2}} and {{3}}",
            ),
            _section(
                "阅读",
                "reading",
                tuple(
                    _question(
                        number,
                        "reading",
                        score=2.0,
                        topic="阅读",
                        options=("a", "b", "c", "d"),
                        answer={"choices": [1]},
                    )
                    for number in (4, 5)
                ),
                material="Reading passage",
            ),
            _section(
                "翻译",
                "translation",
                (_question(6, "translation", score=15.0, topic="翻译", answer={"text": "译文"}),),
            ),
        ),
    )


def _cs408(year: int) -> ImportedPaper:
    return _paper(
        "cs408",
        year,
        (
            _section(
                "一、单选",
                "single",
                (
                    _question(
                        1,
                        "single",
                        score=2.0,
                        topic="数据结构",
                        options=("a", "b", "c", "d"),
                        answer={"choices": [0]},
                    ),
                    _question(
                        2,
                        "single",
                        score=2.0,
                        topic="操作系统",
                        options=("a", "b", "c", "d"),
                        answer={"choices": [1]},
                    ),
                ),
            ),
            _section(
                "二、综合",
                "comprehensive",
                (
                    _question(
                        3,
                        "comprehensive",
                        score=10.0,
                        topic="组成原理",
                        answer={"text": "参考答案"},
                    ),
                ),
            ),
        ),
    )


def _seed(tmp_path: Path) -> None:
    store = BankStore(tmp_path / "bank.db", tmp_path / "bank-assets")
    for paper in (
        _politics(2020),
        _politics(2019),
        _math2(2020),
        _math2(2019),
        _english2(2020),
        _english2(2019),
        _cs408(2020),
        _cs408(2019),
    ):
        store.save_paper(paper)


def _prompt(messages: list[ModelMessage]) -> str:
    prompt = ""
    for message in messages:
        for part in getattr(message, "parts", ()):
            content = getattr(part, "content", None)
            if isinstance(content, str):
                prompt += content
            elif isinstance(content, list):
                parts = cast("list[Any]", content)
                prompt += "\n".join(item if isinstance(item, str) else "<image>" for item in parts)
    return prompt


def _replies(messages: list[ModelMessage], _: AgentInfo) -> ModelResponse:
    payload = GRADED if MARKER in _prompt(messages) else RUBRIC
    return ModelResponse(parts=[ToolCallPart("final_result", payload)])


def _by_score(messages: list[ModelMessage], _: AgentInfo) -> ModelResponse:
    """按学生答案里的字样挑批改结果：用来分别验证 Hard（0.6）和 Again（0）。"""
    prompt = _prompt(messages)
    if MARKER not in prompt:
        return ModelResponse(parts=[ToolCallPart("final_result", RUBRIC)])
    payload = GRADED_HARD if "半对" in prompt else GRADED_ALL_MISS
    return ModelResponse(parts=[ToolCallPart("final_result", payload)])


def _client(tmp_path: Path, *, fake_model: bool = False, **overrides: Any) -> TestClient:
    settings = Settings(
        llm_model=OFFLINE_MODEL,
        bank_path=tmp_path / "bank.db",
        bank_assets=tmp_path / "bank-assets",
        **overrides,
    )
    app = create_app(settings)
    if fake_model:
        app.state.services = dataclasses.replace(
            app.state.services, tutor_agent=Agent(FunctionModel(_replies), deps_type=type(None))
        )
    return TestClient(app, "http://localhost")


def _learning_client(
    tmp_path: Path, *, fake_model: bool = False, replies: Any = None
) -> TestClient:
    client = _client(
        tmp_path, fake_model=fake_model, memory_enabled=True, memory_path=tmp_path / "memory.db"
    )
    if replies is not None:
        services = cast("Any", client.app.state.services)  # type: ignore[attr-defined]
        client.app.state.services = dataclasses.replace(  # type: ignore[attr-defined]
            services, tutor_agent=Agent(FunctionModel(replies), deps_type=type(None))
        )
    return client


def _learning(tmp_path: Path) -> LearningStore:
    return LearningStore(tmp_path / "memory.db")


def _exam(client: TestClient, **body: Any) -> dict[str, Any]:
    response = client.post("/bank/exams", json=body)
    assert response.status_code == 200, response.text
    return response.json()


def start_politics_exam(tmp_path: Path) -> tuple[TestClient, dict[str, Any]]:
    _seed(tmp_path)
    client = _client(tmp_path)
    return client, _exam(client, kind="real", subject="politics", paper_id="politics-2020")


def _no_answers(payload: Any) -> None:
    if isinstance(payload, dict):
        data = cast("dict[Any, Any]", payload)
        assert not {"answer", "explanation", "solution", "correct"} & set(data), data
        for value in data.values():
            _no_answers(value)
    elif isinstance(payload, list):
        for item in cast("list[Any]", payload):
            _no_answers(item)


def _rows(path: Path, sql: str, params: tuple[Any, ...] = ()) -> list[tuple[Any, ...]]:
    with sqlite3.connect(path) as connection:
        return connection.execute(sql, params).fetchall()


def test_a_real_exam_keeps_the_paper_numbers_and_scores(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    exam = _exam(client, kind="real", subject="math2", paper_id="math2-2020")

    assert exam["questions"] == 4
    assert exam["total_score"] == 27.0
    assert exam["duration_min"] == 180
    assert exam["paper_ids"] == ["math2-2020"]
    assert exam["status"] == "in_progress"
    assert exam["blueprint"]["rule"] == "real"

    detail = client.get(f"/bank/exams/{exam['id']}").json()
    numbers = [q["number"] for section in detail["sections"] for q in section["questions"]]
    scores = [q["score"] for section in detail["sections"] for q in section["questions"]]
    assert numbers == [1, 2, 3, 4]
    assert scores == [5.0, 5.0, 5.0, 12.0]
    assert detail["answers"] == []
    assert 0 < detail["exam"]["remaining_seconds"] <= 180 * 60
    assert detail["exam"]["late"] is False


def test_a_simulated_exam_follows_the_latest_paper(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    exam = _exam(client, kind="simulated", subject="math2")
    detail = client.get(f"/bank/exams/{exam['id']}").json()
    questions = [q for section in detail["sections"] for q in section["questions"]]

    assert exam["kind"] == "simulated"
    assert exam["blueprint"]["source_year"] == 2020
    assert [kind["kind"] for kind in exam["blueprint"]["kinds"]] == ["choice", "fill", "solution"]
    assert [kind["questions"] for kind in exam["blueprint"]["kinds"]] == [2, 1, 1]
    assert exam["total_score"] == 27.0
    assert [q["score"] for q in questions] == [5.0, 5.0, 5.0, 12.0]
    ids = [q["id"] for q in questions]
    assert len(ids) == len(set(ids))
    assert sum(exam["blueprint"]["years"].values()) == 4

    # 只从题库抽题，不编题：卷面上的每一道都在题库里。
    known = {
        item["id"]
        for item in client.get("/bank/questions", params={"subject": "math2"}).json()["questions"]
    }
    assert set(ids) <= known


def _pool_item(index: int, year: int, topic: str, *, kind: str = "single") -> PoolQuestion:
    return PoolQuestion(
        id=f"cs408-{year}-{index}",
        paper_id=f"cs408-{year}",
        section_id=f"cs408-{year}-s",
        year=year,
        number=index,
        kind=kind,
        score=1.0,
        topic=topic,
        has_material=False,
        has_answer=True,
    )


def test_simulated_topics_follow_the_history_frequency() -> None:
    # 最近一年两题的考点很少见，近十年里 C 出现得最多：两题都该抽 C（允许跨年）。
    pool = [_pool_item(1, 2020, "A"), _pool_item(2, 2020, "B")]
    pool += [_pool_item(index, 2019, "C") for index in range(1, 11)]
    pool += [_pool_item(1, 2018, "D")]

    assembled = assemble_simulated(pool, subject="cs408")

    assert assembled is not None
    assert [item.topic for item in assembled.items] == ["C", "C"]
    assert [item.year for item in assembled.items] == [2019, 2019]


def test_a_thin_bank_degrades_without_inventing_questions(tmp_path: Path) -> None:
    store = BankStore(tmp_path / "bank.db", tmp_path / "bank-assets")
    store.save_paper(
        _paper(
            "cs408",
            2024,
            (
                _section(
                    "一、单选",
                    "single",
                    (
                        _question(
                            1,
                            "single",
                            score=2.0,
                            options=("a", "b"),
                            answer={"choices": [0]},
                        ),
                        _question(
                            2,
                            "single",
                            score=2.0,
                            options=("a", "b"),
                            answer={"choices": [1]},
                        ),
                        # 没有答案的题不进仿真卷：判不了分，也不编答案。
                        _question(
                            3,
                            "single",
                            score=2.0,
                            options=("a", "b"),
                            verify="missing_answer",
                        ),
                    ),
                ),
            ),
        )
    )
    client = _client(tmp_path)

    exam = _exam(client, kind="simulated", subject="cs408")
    detail = client.get(f"/bank/exams/{exam['id']}").json()

    assert exam["questions"] == 2
    assert exam["total_score"] == 4.0
    assert [q["id"] for section in detail["sections"] for q in section["questions"]] == [
        "cs408-2024-1",
        "cs408-2024-2",
    ]


def test_creating_the_same_simulated_exam_twice_picks_the_same_questions(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    first = _exam(client, kind="simulated", subject="english2")
    second = _exam(client, kind="simulated", subject="english2")

    def ids(exam: dict[str, Any]) -> list[str]:
        detail = client.get(f"/bank/exams/{exam['id']}").json()
        return [q["id"] for section in detail["sections"] for q in section["questions"]]

    assert ids(first) == ids(second)
    assert len(ids(first)) == 6
    assert all(question.startswith("english2-") for question in ids(first))


def test_the_exam_lifecycle_from_answers_to_grades(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, fake_model=True)
    exam = _exam(client, kind="real", subject="math2", paper_id="math2-2020")
    exam_id = exam["id"]

    saved = client.put(
        f"/bank/exams/{exam_id}/answers",
        json={"question_id": "math2-2020-1", "choice": 1, "elapsed_ms": 1000},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["choice"] == 1

    # 反复改：同一题只留一行，最后一次为准；没再传 elapsed_ms 时保留上一次的用时。
    client.put(f"/bank/exams/{exam_id}/answers", json={"question_id": "math2-2020-1", "choice": 0})
    client.put(
        f"/bank/exams/{exam_id}/answers",
        json={"question_id": "math2-2020-4", "text": "我的解答", "elapsed_ms": 3000},
    )
    detail = client.get(f"/bank/exams/{exam_id}").json()
    assert sorted(answer["question_id"] for answer in detail["answers"]) == [
        "math2-2020-1",
        "math2-2020-4",
    ]
    first = next(a for a in detail["answers"] if a["question_id"] == "math2-2020-1")
    assert first["choice"] == 0 and first["elapsed_ms"] == 1000

    submitted = client.post(f"/bank/exams/{exam_id}/submit")
    assert submitted.status_code == 200, submitted.text
    body = submitted.json()
    assert body["exam"]["status"] == "submitted"
    assert body["exam"]["score"] == 0.0
    assert [item["question_id"] for item in body["pending"]] == ["math2-2020-4"]

    graded = client.post(f"/bank/exams/{exam_id}/grade")
    assert graded.status_code == 200, graded.text
    body = graded.json()
    # 批改的返回里只有评价，没有答案原文（答案只在成绩页出现）。
    # 评分表 4/4/2 按题目 12 分缩放成 4.8/4.8/2.4，判 hit / hit / miss → 9.6。
    assert "answer" not in body["graded"]
    assert body["graded"]["score"] == 9.6
    assert body["graded"]["max_score"] == 12.0
    assert body["remaining"] == 0
    assert body["exam"]["status"] == "graded"

    stored = _rows(
        tmp_path / "bank.db",
        "SELECT mode, exam_id, viewed_answer FROM attempts WHERE id = ?",
        (f"exam:{exam_id}:math2-2020-4",),
    )
    assert stored == [("exam", exam_id, 0)]

    result = client.get(f"/bank/exams/{exam_id}/result")
    assert result.status_code == 200, result.text
    body = result.json()
    assert body["score"] == 9.6
    assert body["choice_score"] == 0.0
    assert body["text_score"] == 9.6
    assert body["choice_max"] == 10.0
    assert body["text_max"] == 17.0
    assert body["timing"]["total_ms"] == 4000
    assert body["timing"]["answered"] == 2
    # 空着没答的题也算失分，一起进错题列表。
    assert {item["question_id"] for item in body["mistakes"]} == {
        "math2-2020-1",
        "math2-2020-2",
        "math2-2020-3",
        "math2-2020-4",
    }
    wrong = next(item for item in body["mistakes"] if item["question_id"] == "math2-2020-1")
    assert wrong["answer"] == {"choices": [1]}
    assert wrong["choice"] == 0
    assert [item["topic"] for item in body["by_topic"]]
    assert body["compare"]


def test_behavior_travels_with_the_answer_and_reaches_the_result(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)
    exam = _exam(client, kind="real", subject="math2", paper_id="math2-2020")
    exam_id = exam["id"]
    behavior = {
        "view_ms": 42_000,
        "first_input_ms": 5_000,
        "input_ms": 30_000,
        "edits": 3,
        "choice_changes": [
            {"at_ms": 1000, "choice": 2},
            {"at_ms": 2000, "choice": [1, 3]},
            {"at_ms": 3000, "choice": 1},
        ],
        "text_changes": [],
        "focus_away": 1,
        "board_used": True,
        "board_strokes": 12,
        "board_ms": 9_000,
    }
    saved = client.put(
        f"/bank/exams/{exam_id}/answers",
        json={"question_id": "math2-2020-1", "choice": 1, "observation": behavior},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["observation"]["view_ms"] == 42_000

    # 交卷前也能读回来（这是学生自己的行为记录，不是答案）。
    detail = client.get(f"/bank/exams/{exam_id}").json()
    assert detail["answers"][0]["observation"]["choice_changes"][-1]["choice"] == 1

    assert client.post(f"/bank/exams/{exam_id}/submit").status_code == 200
    body = client.get(f"/bank/exams/{exam_id}/result").json()
    behavior_out = next(item for item in body["behaviors"] if item["number"] == 1)
    assert behavior_out["question_id"] == "math2-2020-1"
    assert behavior_out["behavior"]["board_used"] is True
    assert behavior_out["behavior"]["focus_away"] == 1
    assert body["observation"] is None


def test_behavior_can_be_recorded_for_a_question_left_unanswered(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)
    exam = _exam(client, kind="real", subject="math2", paper_id="math2-2020")
    exam_id = exam["id"]

    observed = client.put(
        f"/bank/exams/{exam_id}/observe",
        json={"question_id": "math2-2020-3", "observation": {"view_ms": 9_000, "edits": 0}},
    )
    assert observed.status_code == 204, observed.text
    assert (
        client.put(
            f"/bank/exams/{exam_id}/observe",
            json={"question_id": "math2-2020-3", "observation": {"view_ms": "x"}},
        ).status_code
        == 422
    )
    assert (
        client.put(
            f"/bank/exams/{exam_id}/observe",
            json={"question_id": "math2-9999-1", "observation": {}},
        ).status_code
        == 404
    )

    assert client.post(f"/bank/exams/{exam_id}/submit").status_code == 200
    result = client.get(f"/bank/exams/{exam_id}/result").json()
    row = next(item for item in result["behaviors"] if item["number"] == 3)
    assert row["behavior"]["view_ms"] == 9_000


def test_the_scratch_board_image_is_stored_on_submit(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)
    exam = _exam(client, kind="real", subject="math2", paper_id="math2-2020")
    exam_id = exam["id"]
    image = _uri(b"\x89PNG\r\n\x1a\nfake")

    assert client.post(f"/bank/exams/{exam_id}/board", json={"image": image}).status_code == 200
    assert (
        client.post(f"/bank/exams/{exam_id}/submit", json={"board_image": image}).status_code == 200
    )
    stored = _rows(tmp_path / "bank.db", "SELECT board_image FROM exams WHERE id = ?", (exam_id,))
    assert stored and isinstance(stored[0][0], str)
    assert (tmp_path / "bank-assets" / str(stored[0][0])).is_file()
    # 交卷后不能再传草稿。
    assert client.post(f"/bank/exams/{exam_id}/board", json={"image": image}).status_code == 409


def _observation_reply(messages: list[ModelMessage], _: AgentInfo) -> ModelResponse:
    return ModelResponse(parts=[TextPart("每道选择题都停留很久，改答两次，草稿用得多。")])


def test_generating_an_observation_stores_it_and_remembers_the_habit(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _learning_client(tmp_path)
    services = cast("Any", client.app.state.services)  # type: ignore[attr-defined]
    client.app.state.services = dataclasses.replace(  # type: ignore[attr-defined]
        services, tutor_agent=Agent(FunctionModel(_observation_reply), deps_type=type(None))
    )
    exam = _exam(client, kind="real", subject="math2", paper_id="math2-2020")
    exam_id = exam["id"]
    client.put(
        f"/bank/exams/{exam_id}/answers",
        json={"question_id": "math2-2020-1", "choice": 0, "elapsed_ms": 60_000},
    )
    client.post(f"/bank/exams/{exam_id}/submit")

    before = client.get(f"/bank/exams/{exam_id}").json()["exam"]
    assert before["observation"] is None
    generated = client.post(f"/bank/exams/{exam_id}/observation")
    assert generated.status_code == 200, generated.text
    assert "停留很久" in generated.json()["text"]

    after = client.get(f"/bank/exams/{exam_id}").json()["exam"]
    assert after["observation"]["text"] == generated.json()["text"]
    # 已经生成过就不再调用模型，原样返回。
    again = client.post(f"/bank/exams/{exam_id}/observation")
    assert again.status_code == 200
    assert again.json() == generated.json()

    notes = client.get("/memory", params={"kind": "habit"}).json()["notes"]
    assert any("模拟考试观察" in note["text"] for note in notes)


def test_observation_needs_a_submitted_exam(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)
    exam = _exam(client, kind="real", subject="math2", paper_id="math2-2020")
    assert client.post(f"/bank/exams/{exam['id']}/observation").status_code == 409


def test_an_observation_only_row_is_still_unanswered_at_submit(tmp_path: Path) -> None:
    """行为上报插入的全空行不能把题目变成已作答，也不能悄悄改变分数和统计。"""
    _seed(tmp_path)
    client = _client(tmp_path)
    plain = _exam(client, kind="real", subject="math2", paper_id="math2-2020")
    observed = _exam(client, kind="real", subject="math2", paper_id="math2-2020")

    # 只看过、没作答：选择题和主观题各报一次行为。
    for question_id in ("math2-2020-1", "math2-2020-3"):
        assert (
            client.put(
                f"/bank/exams/{observed['id']}/observe",
                json={"question_id": question_id, "observation": {"view_ms": 3_000}},
            ).status_code
            == 204
        )
    detail = client.get(f"/bank/exams/{observed['id']}").json()
    empty = next(item for item in detail["answers"] if item["question_id"] == "math2-2020-1")
    assert empty["choice"] is None and empty["text"] is None and empty["image_path"] is None

    assert client.post(f"/bank/exams/{plain['id']}/submit").status_code == 200
    assert client.post(f"/bank/exams/{observed['id']}/submit").status_code == 200
    base = client.get(f"/bank/exams/{plain['id']}/result").json()
    with_observation = client.get(f"/bank/exams/{observed['id']}/result").json()

    for key in ("score", "choice_score", "text_score", "timing", "pending", "unscored"):
        assert with_observation[key] == base[key], key
    assert {item["question_id"] for item in with_observation["mistakes"]} == {
        item["question_id"] for item in base["mistakes"]
    }
    # 没作答的单选题仍是「空着、0 分」，而不是因为多了一行就成了别的状态。
    empty_mistake = next(
        item for item in with_observation["mistakes"] if item["question_id"] == "math2-2020-1"
    )
    assert empty_mistake["choice"] is None
    assert empty_mistake["score"] == 0
    assert with_observation["timing"]["answered"] == base["timing"]["answered"] == 0


def test_an_old_exam_database_gets_the_observation_columns(tmp_path: Path) -> None:
    _seed(tmp_path)
    with sqlite3.connect(tmp_path / "bank.db") as connection:
        connection.execute("ALTER TABLE exams DROP COLUMN observation")
        connection.execute("ALTER TABLE exams DROP COLUMN board_image")
        connection.execute("ALTER TABLE exam_answers DROP COLUMN observation")

    client = _client(tmp_path)
    exam = _exam(client, kind="real", subject="math2", paper_id="math2-2020")
    assert (
        client.put(
            f"/bank/exams/{exam['id']}/observe",
            json={"question_id": "math2-2020-1", "observation": {"view_ms": 1_000}},
        ).status_code
        == 204
    )
    # 迁移可重复执行：再开一次不会因为列已经存在而失败。
    client = _client(tmp_path)
    assert client.get(f"/bank/exams/{exam['id']}").status_code == 200


def test_nothing_before_submitting_reveals_answers(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, fake_model=True)

    created = client.post("/bank/exams", json={"kind": "simulated", "subject": "politics"})
    assert created.status_code == 200
    _no_answers(created.json())
    exam_id = created.json()["id"]
    _no_answers(client.get("/bank/exams").json())
    detail = client.get(f"/bank/exams/{exam_id}").json()
    _no_answers(detail)
    question = detail["sections"][0]["questions"][0]
    saved = client.put(
        f"/bank/exams/{exam_id}/answers",
        json={"question_id": question["id"], "choice": 0},
    )
    assert saved.status_code == 200, saved.text
    _no_answers(saved.json())
    _no_answers(client.post(f"/bank/exams/{exam_id}/submit").json())
    # 没有已作答的主观题，批改什么都不做，也不会借机吐答案。
    graded = client.post(f"/bank/exams/{exam_id}/grade").json()
    assert graded["graded"] is None
    # 交卷时就没有待批的题：状态直接是已批改，不能永远停在「待批改」。
    assert graded["exam"]["status"] == "graded"
    assert "answer" not in graded


def test_multiple_choice_must_match_every_option(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)

    partial = _exam(client, kind="real", subject="politics", paper_id="politics-2020")
    client.put(
        f"/bank/exams/{partial['id']}/answers",
        json={"question_id": "politics-2020-3", "choice": [0]},
    )
    assert client.post(f"/bank/exams/{partial['id']}/submit").json()["exam"]["score"] == 0.0

    exact = _exam(client, kind="real", subject="politics", paper_id="politics-2020")
    client.put(
        f"/bank/exams/{exact['id']}/answers",
        json={"question_id": "politics-2020-3", "choice": [2, 0]},
    )
    assert client.post(f"/bank/exams/{exact['id']}/submit").json()["exam"]["score"] == 2.0


def test_a_late_submission_is_marked(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)
    exam = _exam(client, kind="real", subject="math2", paper_id="math2-2020")
    with sqlite3.connect(tmp_path / "bank.db") as connection:
        connection.execute(
            "UPDATE exams SET started_at = '2020-01-01T00:00:00+00:00' WHERE id = ?",
            (exam["id"],),
        )

    detail = client.get(f"/bank/exams/{exam['id']}").json()
    assert detail["exam"]["remaining_seconds"] < 0

    submitted = client.post(f"/bank/exams/{exam['id']}/submit").json()
    assert submitted["late"] is True
    assert submitted["exam"]["late"] is True


def test_export_is_a_docx_zip(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)
    exam = _exam(client, kind="real", subject="politics", paper_id="politics-2020")

    response = client.get(f"/bank/exams/{exam['id']}/export.docx")
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
    assert response.content[:2] == b"PK"
    with zipfile.ZipFile(BytesIO(response.content)) as archive:
        assert "word/document.xml" in archive.namelist()
        text = archive.read("word/document.xml").decode()
    assert "模拟考" in text
    assert "答题卡" in text

    assert client.get(f"/bank/exams/{exam['id']}/export.docx?answers=1").status_code == 409
    client.post(f"/bank/exams/{exam['id']}/submit")
    with_answers = client.get(f"/bank/exams/{exam['id']}/export.docx?answers=1")
    assert with_answers.status_code == 200, with_answers.text
    with zipfile.ZipFile(BytesIO(with_answers.content)) as archive:
        text = archive.read("word/document.xml").decode()
    assert "参考答案" in text


def _uri(data: bytes, media_type: str = "image/png") -> str:
    return f"data:{media_type};base64,{base64.b64encode(data).decode()}"


def test_an_image_answer_is_stored_and_kept(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)
    exam = _exam(client, kind="real", subject="politics", paper_id="politics-2020")
    path = f"/bank/exams/{exam['id']}/answers"

    saved = client.put(
        path, json={"question_id": "politics-2020-4", "image": _uri(b"\x89PNG fake")}
    )
    assert saved.status_code == 200, saved.text
    image_path = saved.json()["image_path"]
    assert image_path and image_path.startswith("answers/")
    assert (tmp_path / "bank-assets" / image_path).is_file()

    # 只改文字时保留上一张图，不然改个字就把答卷弄丢了。
    updated = client.put(path, json={"question_id": "politics-2020-4", "text": "补一句话"})
    assert updated.status_code == 200
    assert updated.json()["image_path"] == image_path
    assert updated.json()["text"] == "补一句话"

    too_big = b"\x89PNG" + b"\0" * (8 * 1024 * 1024)
    response = client.put(path, json={"question_id": "politics-2020-4", "image": _uri(too_big)})
    assert response.status_code == 413


def test_grading_an_image_answer_needs_vision(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, llm_vision=False)
    exam = _exam(client, kind="real", subject="politics", paper_id="politics-2020")
    client.put(
        f"/bank/exams/{exam['id']}/answers",
        json={"question_id": "politics-2020-4", "image": _uri(b"\x89PNG fake")},
    )
    client.post(f"/bank/exams/{exam['id']}/submit")

    response = client.post(f"/bank/exams/{exam['id']}/grade")

    assert response.status_code == 409
    assert "看图" in response.json()["detail"]


def test_errors_are_404_409_and_422(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, access_token="secret")

    assert client.get("/bank/exams").status_code == 401
    headers = {"Authorization": "Bearer secret"}
    assert client.get("/bank/exams", headers=headers).json() == {"exams": []}
    assert client.get("/bank/exams/nope", headers=headers).status_code == 404
    assert client.delete("/bank/exams/nope", headers=headers).status_code == 404
    assert (
        client.post(
            "/bank/exams", json={"kind": "real", "subject": "math2"}, headers=headers
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/bank/exams",
            json={"kind": "real", "subject": "cs408", "paper_id": "math2-2020"},
            headers=headers,
        ).status_code
        == 422
    )
    created = client.post(
        "/bank/exams",
        json={"kind": "real", "subject": "math2", "paper_id": "math2-2020"},
        headers=headers,
    )
    assert created.status_code == 200, created.text
    exam = created.json()
    assert (
        client.put(
            f"/bank/exams/{exam['id']}/answers",
            json={"question_id": "math2-2020-1", "choice": 9},
            headers=headers,
        ).status_code
        == 422
    )
    assert (
        client.put(
            f"/bank/exams/{exam['id']}/answers",
            json={"question_id": "math2-2020-4"},
            headers=headers,
        ).status_code
        == 422
    )
    assert client.get(f"/bank/exams/{exam['id']}/result", headers=headers).status_code == 409
    assert client.post(f"/bank/exams/{exam['id']}/grade", headers=headers).status_code == 409
    client.post(f"/bank/exams/{exam['id']}/submit", headers=headers)
    assert client.post(f"/bank/exams/{exam['id']}/submit", headers=headers).status_code == 409
    assert (
        client.put(
            f"/bank/exams/{exam['id']}/answers",
            json={"question_id": "math2-2020-1", "choice": 1},
            headers=headers,
        ).status_code
        == 409
    )

    assert client.delete(f"/bank/exams/{exam['id']}", headers=headers).status_code == 204
    assert client.get(f"/bank/exams/{exam['id']}", headers=headers).status_code == 404


def test_a_missing_bank_is_404(tmp_path: Path) -> None:
    client = _client(tmp_path)

    response = client.get("/bank/exams")

    assert response.status_code == 404
    assert json.loads(response.text)["detail"]


def test_the_list_shows_history_without_answers(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)
    exam = _exam(client, kind="real", subject="politics", paper_id="politics-2020")

    (item,) = client.get("/bank/exams").json()["exams"]

    assert item["id"] == exam["id"]
    assert item["questions"] == 4
    assert item["total_score"] == 14.0


def test_submitting_records_mastery_and_mistakes(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _learning_client(tmp_path)
    math = _exam(client, kind="real", subject="math2", paper_id="math2-2020")
    politics = _exam(client, kind="real", subject="politics", paper_id="politics-2020")
    # 第 1 题答对、第 2 题答错；填空和解答题空着（没作答的等于跳过，不记）。
    client.put(
        f"/bank/exams/{math['id']}/answers",
        json={"question_id": "math2-2020-1", "choice": 1, "elapsed_ms": 1000},
    )
    client.put(
        f"/bank/exams/{math['id']}/answers",
        json={"question_id": "math2-2020-2", "choice": 0, "elapsed_ms": 2000},
    )
    # 政治：单选答对，多选只选了一个（答错，但只记掌握度、不进错题本）。
    client.put(
        f"/bank/exams/{politics['id']}/answers",
        json={"question_id": "politics-2020-1", "choice": 0},
    )
    client.put(
        f"/bank/exams/{politics['id']}/answers",
        json={"question_id": "politics-2020-3", "choice": [0]},
    )

    assert client.post(f"/bank/exams/{math['id']}/submit").status_code == 200
    assert client.post(f"/bank/exams/{politics['id']}/submit").status_code == 200
    # 交卷只能交一次，重发也不重复记账。
    assert client.post(f"/bank/exams/{math['id']}/submit").status_code == 409

    learning = _learning(tmp_path)
    stats = learning.stats()
    assert (stats.attempts, stats.correct, stats.concepts) == (4, 2, 4)
    concepts = {concept.name: concept for concept in learning.recent(20)}
    assert concepts["极限"].correct == 1
    assert concepts["导数"].correct == 0
    assert concepts["马原"].correct == 1
    assert concepts["毛中特"].correct == 0
    # 没作答的题不记：数学二的解答题、政治的分析题都不该冒出知识点。
    assert "定积分" not in concepts
    assert "史纲" not in concepts

    mistakes = learning.mistakes(20)
    assert [mistake.id for mistake in mistakes] == [f"exam:{math['id']}:math2-2020-2"]
    wrong = mistakes[0]
    assert (wrong.concept, wrong.question, wrong.options) == (
        "导数",
        "第 2 题题干",
        ["1", "2", "3", "4"],
    )
    assert (wrong.answer, wrong.choice, wrong.explanation) == (2, 0, "")

    listed = client.get("/learning/mistakes").json()["mistakes"]
    assert [(item["id"], item["question_id"]) for item in listed] == [(wrong.id, "math2-2020-2")]


def test_grading_an_exam_records_mastery_by_score(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _learning_client(tmp_path, replies=_by_score)
    exam = _exam(client, kind="real", subject="math2", paper_id="math2-2020")
    client.put(
        f"/bank/exams/{exam['id']}/answers",
        json={"question_id": "math2-2020-3", "text": "半对", "elapsed_ms": 4000},
    )
    client.put(
        f"/bank/exams/{exam['id']}/answers",
        json={"question_id": "math2-2020-4", "text": "全错"},
    )
    client.post(f"/bank/exams/{exam['id']}/submit")

    # 得分率 0.6：算过、按 Hard 排期，不进错题本。
    half = client.post(f"/bank/exams/{exam['id']}/grade")
    assert half.status_code == 200, half.text
    assert (half.json()["graded"]["score"], half.json()["graded"]["correct"]) == (3.0, True)
    # 一个采分点都没踩到：算没掌握，进错题本。
    none = client.post(f"/bank/exams/{exam['id']}/grade")
    assert none.status_code == 200, none.text
    assert (none.json()["graded"]["score"], none.json()["graded"]["correct"]) == (0.0, False)

    learning = _learning(tmp_path)
    stats = learning.stats()
    assert (stats.attempts, stats.correct, stats.concepts) == (2, 1, 2)
    concepts = {concept.name: concept for concept in learning.recent(20)}
    assert concepts["极限"].stability == fsrs.first_review(fsrs.Rating.HARD).stability
    assert concepts["定积分"].stability == fsrs.first_review(fsrs.Rating.AGAIN).stability

    mistakes = client.get("/learning/mistakes").json()["mistakes"]
    assert len(mistakes) == 1
    wrong = mistakes[0]
    assert wrong["id"] == f"exam:{exam['id']}:math2-2020-4"
    assert wrong["question_id"] == "math2-2020-4"
    assert (wrong["concept"], wrong["options"]) == ("定积分", [])
    assert wrong["answer"] == {"text": "用换元法算得 2"}
    assert wrong["choice"] == {"text": "全错"}
    assert wrong["explanation"] == "没踩到采分点。"

    # 批改完再调一次：没有待批的题，什么都不做，也不会重复记一次。
    again = client.post(f"/bank/exams/{exam['id']}/grade")
    assert again.status_code == 200
    assert again.json()["graded"] is None
    assert learning.stats() == stats


def test_an_exam_works_without_learning_storage(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path)
    exam = _exam(client, kind="real", subject="math2", paper_id="math2-2020")
    client.put(
        f"/bank/exams/{exam['id']}/answers",
        json={"question_id": "math2-2020-2", "choice": 0},
    )

    submitted = client.post(f"/bank/exams/{exam['id']}/submit")

    assert submitted.status_code == 200
    assert submitted.json()["exam"]["score"] == 0.0
    assert client.get("/learning/mistakes").status_code == 501
