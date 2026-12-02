"""主观题批改：评分表生成与缓存、批改输出校验、图片、幂等、限流、超时和错题本。"""

import base64
import dataclasses
import sqlite3
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic_ai import Agent, BinaryContent
from pydantic_ai.messages import (
    ModelMessage,
    ModelRequest,
    ModelResponse,
    ToolCallPart,
    UserPromptPart,
)
from pydantic_ai.models.function import AgentInfo, FunctionModel

from asktolearn.app import create_app
from asktolearn.bank import grading
from asktolearn.bank.models import Attempt, ImportedPaper, ImportedQuestion, ImportedSection
from asktolearn.bank.store import BankStore
from asktolearn.config import OFFLINE_MODEL, Settings

ASSET_NAME = "math2/2016/16-fig.png"
PNG = b"\x89PNG\r\n\x1a\nfake-answer-bytes"
TEXT_ANSWER = "先取 ε>0；再取 N=⌈1/ε⌉；最后说明 n>N 时成立"

RUBRIC: dict[str, Any] = {
    "steps": [
        {"title": "理解题意", "max": 4, "criteria": "写清要证的极限"},
        {"title": "取 ε 与 N", "max": 3, "criteria": "给出 N 的构造"},
        {"title": "结论", "max": 3, "criteria": "说明 n>N 时成立"},
    ],
    "notes": "等价解法同样给分",
}


def _grade(*verdicts: str, **overrides: Any) -> dict[str, Any]:
    """造一份模型的批改输出：只给每个采分点的命中程度，分数由服务端算。"""
    chosen = verdicts or ("hit", "hit", "partial")
    payload: dict[str, Any] = {
        "steps": [
            {"number": index, "verdict": verdict, "comment": f"第 {index} 点：考生原话"}
            for index, verdict in enumerate(chosen, start=1)
        ],
        "comments": [{"text": "这里少写了一句", "x": 0.1, "y": 0.2, "w": 0.3, "h": 0.1}],
        "errors": [{"type": "method", "evidence": "第三步没有说明为什么成立"}],
        "summary": "命中 2 个采分点，最该补「结论」这一条。",
    }
    payload.update(overrides)
    return payload


def _seed(tmp_path: Path) -> None:
    assets = tmp_path / "bank-assets"
    target = assets / ASSET_NAME
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(PNG)
    store = BankStore(tmp_path / "bank.db", assets, tmp_path / "bank-report.json")
    store.save_paper(
        ImportedPaper(
            subject="math2",
            year=2016,
            title="2016 数学二",
            score_total=27,
            duration_min=180,
            source="fixture",
            sections=(
                ImportedSection(
                    title="三、解答题",
                    kind="solution",
                    score=27,
                    questions=(
                        ImportedQuestion(
                            number=15,
                            kind="solution",
                            stem="用极限定义证明 lim sin x / x = 1",
                            options=(),
                            answer={"text": TEXT_ANSWER},
                            score=10.0,
                            topic="极限",
                            tags=(),
                            images=(),
                            verify="single_source",
                        ),
                        ImportedQuestion(
                            number=16,
                            kind="solution",
                            stem="看图求面积",
                            options=(),
                            answer={"text": "面积是 2"},
                            score=12.0,
                            topic="定积分",
                            tags=(),
                            images=(ASSET_NAME,),
                            verify="single_source",
                        ),
                        ImportedQuestion(
                            number=17,
                            kind="choice",
                            stem="选一个",
                            options=("1", "2", "3", "4"),
                            answer={"choices": [2]},
                            score=5.0,
                            topic="选择",
                            tags=(),
                            images=(),
                            verify="single_source",
                        ),
                    ),
                ),
            ),
        )
    )


def _prompt_text(messages: list[ModelMessage]) -> str:
    request = messages[-1]
    assert isinstance(request, ModelRequest)
    for part in request.parts:
        if not isinstance(part, UserPromptPart):
            continue
        content = part.content
        if isinstance(content, str):
            return content
        return "\n".join(item if isinstance(item, str) else "<image>" for item in content)
    return ""


def _prompt_images(messages: list[ModelMessage]) -> list[BinaryContent]:
    request = messages[-1]
    assert isinstance(request, ModelRequest)
    images: list[BinaryContent] = []
    for part in request.parts:
        if isinstance(part, UserPromptPart) and not isinstance(part.content, str):
            images.extend(item for item in part.content if isinstance(item, BinaryContent))
    return images


class _Replies:
    """同一个假模型回答两种请求：没「学生作答」的是要评分表，有的是批改。"""

    def __init__(
        self,
        rubric: dict[str, Any] | Exception | None = None,
        graded: dict[str, Any] | Exception | None = None,
    ) -> None:
        self.rubric = RUBRIC if rubric is None else rubric
        self.graded = _grade() if graded is None else graded
        self.prompts: list[str] = []
        self.images: list[list[BinaryContent]] = []
        self.rubric_calls = 0
        self.grade_calls = 0

    def __call__(self, messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        prompt = _prompt_text(messages)
        self.prompts.append(prompt)
        self.images.append(_prompt_images(messages))
        if "【学生作答】" in prompt:
            self.grade_calls += 1
            payload = self.graded
        else:
            self.rubric_calls += 1
            payload = self.rubric
        if isinstance(payload, Exception):
            raise payload
        return ModelResponse(parts=[ToolCallPart("final_result", payload)])


def _client(tmp_path: Path, replies: _Replies | None = None, **overrides: Any) -> TestClient:
    settings = Settings(
        llm_model=OFFLINE_MODEL,
        bank_path=tmp_path / "bank.db",
        bank_assets=tmp_path / "bank-assets",
        bank_report=tmp_path / "bank-report.json",
        **overrides,
    )
    app = create_app(settings)
    # 限流在专门的测试里用假时钟打开，其余测试连批几次不该被挡。
    app.state.grade_limiter = grading.QuestionLimiter(0.0)
    if replies is not None:
        app.state.services = dataclasses.replace(
            app.state.services, tutor_agent=Agent(FunctionModel(replies), deps_type=type(None))
        )
    return TestClient(app, "http://localhost")


def _uri(data: bytes = PNG, media_type: str = "image/png") -> str:
    return f"data:{media_type};base64,{base64.b64encode(data).decode()}"


def _grade_request(client: TestClient, **body: Any) -> Any:
    return client.post(
        "/bank/grade",
        json={"question_id": "math2-2016-15", "attempt_id": "a1", "text": "我的证明", **body},
    )


def _rows(path: Path, sql: str) -> list[tuple[Any, ...]]:
    with sqlite3.connect(path) as connection:
        return connection.execute(sql).fetchall()


def test_a_text_answer_comes_back_graded_point_by_point(tmp_path: Path) -> None:
    _seed(tmp_path)
    replies = _Replies()
    client = _client(tmp_path, replies)

    response = _grade_request(client)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["attempt_id"] == "a1"
    # 采分点 4 / 3 / 3，判的是 hit / hit / partial：4 + 3 + 3÷2（向上取到 0.5）= 8.5。
    assert body["score"] == 8.5
    assert body["max_score"] == 10.0
    assert body["correct"] is True
    assert body["evidence"] == "direct"
    assert body["concept"] == "极限"
    assert [(step["title"], step["score"]) for step in body["steps"]] == [
        ("理解题意", 4.0),
        ("取 ε 与 N", 3.0),
        ("结论", 1.5),
    ]
    assert body["steps"][0]["comment"] == "第 1 点：考生原话"
    # 前端要显示「得分 / 满分」和命中徽标。
    assert [(step["max"], step["verdict"]) for step in body["steps"]] == [
        (4.0, "hit"),
        (3.0, "hit"),
        (3.0, "partial"),
    ]
    assert body["comments"][0]["x"] == 0.1
    assert body["errors"][0]["type"] == "method"
    assert body["summary"] == "命中 2 个采分点，最该补「结论」这一条。"
    assert body["answer"] == {"text": TEXT_ANSWER}
    assert body["rubric"]["total"] == 10.0
    assert [step["max"] for step in body["rubric"]["steps"]] == [4.0, 3.0, 3.0]


def test_the_model_sees_the_stem_reference_answer_and_the_student_answer(tmp_path: Path) -> None:
    _seed(tmp_path)
    replies = _Replies()
    client = _client(tmp_path, replies)

    _grade_request(client)

    grading_prompt = replies.prompts[-1]
    assert "用极限定义证明" in grading_prompt
    assert TEXT_ANSWER in grading_prompt
    assert "我的证明" in grading_prompt
    assert "理解题意" in grading_prompt
    assert "【材料】" not in grading_prompt
    assert "用极限定义证明" in replies.prompts[0]


def test_the_rubric_is_generated_once_and_reused(tmp_path: Path) -> None:
    _seed(tmp_path)
    replies = _Replies()
    client = _client(tmp_path, replies)

    assert _grade_request(client, attempt_id="a1").status_code == 200
    assert _grade_request(client, attempt_id="a2").status_code == 200

    assert replies.rubric_calls == 1
    stored = client.get("/bank/rubrics/math2-2016-15").json()
    assert stored["source"] == "ai"
    assert [step["title"] for step in stored["rubric"]["steps"]] == [
        "理解题意",
        "取 ε 与 N",
        "结论",
    ]
    assert stored["created_at"]


def test_the_same_attempt_returns_the_archived_grade_without_asking_again(
    tmp_path: Path,
) -> None:
    _seed(tmp_path)
    replies = _Replies()
    client = _client(tmp_path, replies)

    first = _grade_request(client, attempt_id="same")
    assert first.status_code == 200
    calls = len(replies.prompts)

    second = _grade_request(client, attempt_id="same")

    assert second.status_code == 200
    assert second.json()["score"] == first.json()["score"]
    assert len(replies.prompts) == calls


def test_an_attempt_id_belonging_to_another_question_is_rejected(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, _Replies())
    assert _grade_request(client, attempt_id="a1").status_code == 200

    response = client.post(
        "/bank/grade",
        json={"question_id": "math2-2016-16", "attempt_id": "a1", "text": "面积是 2"},
    )

    assert response.status_code == 422
    assert "另一道题" in response.json()["detail"]


def test_a_bad_rubric_falls_back_to_equal_points(tmp_path: Path) -> None:
    _seed(tmp_path)
    # 只有一个采分点不合法（至少要 2 条）：生成不出来就用参考答案的要点均分。
    client = _client(
        tmp_path, _Replies(rubric={"steps": [{"title": "a", "max": 5, "criteria": "x"}]})
    )

    response = _grade_request(client)

    assert response.status_code == 200, response.text
    rubric = client.get("/bank/rubrics/math2-2016-15").json()
    assert rubric["source"] == "fallback"
    assert rubric["rubric"]["total"] == 10.0
    assert sum(step["max"] for step in rubric["rubric"]["steps"]) == pytest.approx(10.0)
    assert [step["title"] for step in rubric["rubric"]["steps"]] == [
        "采分点 1",
        "采分点 2",
        "采分点 3",
    ]
    assert "同义" in rubric["rubric"]["notes"]


def test_the_rubric_follows_the_question_score(tmp_path: Path) -> None:
    _seed(tmp_path)
    # 模型给的分值加起来是 100，题目只有 12 分：按比例缩放。
    client = _client(
        tmp_path,
        _Replies(
            rubric={
                "steps": [
                    {"title": "a", "max": 50, "criteria": "x"},
                    {"title": "b", "max": 30, "criteria": "y"},
                    {"title": "c", "max": 20, "criteria": "z"},
                ]
            }
        ),
    )

    response = client.post(
        "/bank/grade",
        json={"question_id": "math2-2016-16", "attempt_id": "b1", "text": "面积是 2"},
    )

    assert response.status_code == 200, response.text
    assert response.json()["max_score"] == 12.0
    rubric = client.get("/bank/rubrics/math2-2016-16").json()["rubric"]
    assert [step["max"] for step in rubric["steps"]] == [6.0, 3.6, 2.4]


@pytest.mark.parametrize(
    ("max_score", "verdict", "expected"),
    [
        (4.0, "hit", 4.0),
        (1.0, "hit", 1.0),
        (3.0, "partial", 1.5),
        (4.0, "partial", 2.0),
        (1.0, "partial", 0.5),
        (1.5, "partial", 1.0),
        (0.4, "partial", 0.4),
        (4.0, "miss", 0.0),
    ],
)
def test_a_point_is_scored_by_its_verdict(max_score: float, verdict: str, expected: float) -> None:
    assert grading.point_score(max_score, verdict) == expected  # type: ignore[arg-type]


def test_a_paraphrase_that_hits_every_point_gets_full_marks(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, _Replies(graded=_grade("hit", "hit", "hit")))

    body = _grade_request(client).json()

    assert body["score"] == 10.0
    assert [step["score"] for step in body["steps"]] == [4.0, 3.0, 3.0]


def test_copying_the_material_only_gets_half_credit_per_point(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, _Replies(graded=_grade("partial", "partial", "partial")))

    body = _grade_request(client).json()

    # 4 / 3 / 3 三个采分点都只判 partial：2 + 1.5 + 1.5 = 5，正好一半。
    assert [step["score"] for step in body["steps"]] == [2.0, 1.5, 1.5]
    assert body["score"] == 5.0
    assert body["max_score"] == 10.0


def test_a_grade_that_skips_a_scoring_point_is_rejected(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, _Replies(graded=_grade("hit", "hit")))

    response = _grade_request(client)

    assert response.status_code == 503
    assert _rows(tmp_path / "bank.db", "SELECT COUNT(*) FROM attempts") == [(0,)]


def test_a_grade_with_a_repeated_point_is_rejected(tmp_path: Path) -> None:
    _seed(tmp_path)
    steps = [
        {"number": 1, "verdict": "hit", "comment": "a"},
        {"number": 1, "verdict": "miss", "comment": "b"},
        {"number": 2, "verdict": "miss", "comment": "c"},
    ]
    client = _client(tmp_path, _Replies(graded=_grade(steps=steps)))

    assert _grade_request(client).status_code == 503


def test_a_comment_outside_the_picture_is_rejected(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(
        tmp_path,
        _Replies(
            graded=_grade(comments=[{"text": "在图片外面", "x": 1.2, "y": 0.5, "w": 0.1, "h": 0.1}])
        ),
    )

    assert _grade_request(client).status_code == 503


def test_an_unknown_error_type_is_rejected(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, _Replies(graded=_grade(errors=[{"type": "别的", "evidence": "x"}])))

    assert _grade_request(client).status_code == 503


def test_an_empty_answer_is_rejected(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, _Replies())

    assert client.post("/bank/grade", json={"question_id": "math2-2016-15"}).status_code == 422
    assert (
        client.post("/bank/grade", json={"question_id": "math2-2016-15", "text": "   "}).status_code
        == 422
    )


def test_only_text_questions_are_graded(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, _Replies())

    response = client.post("/bank/grade", json={"question_id": "math2-2016-17", "text": "选 3"})

    assert response.status_code == 422
    assert "选择题" in response.json()["detail"]
    assert client.post("/bank/grade", json={"question_id": "nope", "text": "x"}).status_code == 404


def test_the_answer_picture_is_stored_and_shown_to_the_model(tmp_path: Path) -> None:
    _seed(tmp_path)
    replies = _Replies()
    client = _client(tmp_path, replies)

    response = client.post(
        "/bank/grade",
        json={"question_id": "math2-2016-16", "attempt_id": "a1", "image": _uri()},
    )

    assert response.status_code == 200, response.text
    image_path = response.json()["image_path"]
    assert image_path.startswith("answers/") and image_path.endswith(".png")
    assert (tmp_path / "bank-assets" / image_path).read_bytes() == PNG
    # 先给题目附图，再给学生的答案图片。
    assert [image.data for image in replies.images[-1]] == [PNG, PNG]
    assert "学生只交了图片" in replies.prompts[-1]
    served = client.get(f"/bank/assets/{image_path}")
    assert served.status_code == 200 and served.content == PNG


def test_an_answer_picture_needs_vision(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, _Replies(), llm_vision=False)

    response = _grade_request(client, image=_uri())

    assert response.status_code == 409
    assert "文字" in response.json()["detail"]


def test_answer_pictures_must_be_png_or_jpeg_and_under_8mb(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, _Replies())

    assert _grade_request(client, image=_uri(media_type="image/gif")).status_code == 400
    big = b"\x00" * (grading.MAX_ANSWER_IMAGE_BYTES + 1)
    assert _grade_request(client, image=_uri(big)).status_code == 413


def test_grading_the_same_attempt_twice_returns_the_stored_result(tmp_path: Path) -> None:
    _seed(tmp_path)
    replies = _Replies()
    client = _client(tmp_path, replies, memory_enabled=True, memory_path=tmp_path / "memory.db")

    first = _grade_request(client, elapsed_ms=1000)
    second = _grade_request(client, elapsed_ms=1000)

    assert first.status_code == second.status_code == 200
    assert first.json() == second.json()
    assert replies.grade_calls == 1
    assert _rows(tmp_path / "memory.db", "SELECT attempts, correct FROM concepts") == [(1, 1)]
    assert _rows(tmp_path / "bank.db", "SELECT COUNT(*) FROM attempts") == [(1,)]


def test_a_viewed_answer_only_archives(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, _Replies(), memory_enabled=True, memory_path=tmp_path / "memory.db")

    body = _grade_request(client, viewed_answer=True).json()

    assert body["evidence"] == "after_explanation"
    stats = client.get("/learning").json()["stats"]
    assert (stats["attempts"], stats["concepts"]) == (0, 0)
    assert client.get("/learning/mistakes").json()["mistakes"] == []
    assert _rows(tmp_path / "bank.db", "SELECT score, viewed_answer FROM attempts") == [(8.5, 1)]


def test_a_low_score_becomes_a_text_mistake(tmp_path: Path) -> None:
    _seed(tmp_path)
    # 4 / 3 / 3 三个采分点判 partial / partial / miss：2 + 1.5 + 0 = 3.5，得分率 < 0.5。
    client = _client(
        tmp_path,
        _Replies(graded=_grade("partial", "partial", "miss")),
        memory_enabled=True,
        memory_path=tmp_path / "memory.db",
    )

    body = _grade_request(client, elapsed_ms=1200).json()

    assert body["score"] == 3.5
    assert body["correct"] is False
    assert _rows(tmp_path / "memory.db", "SELECT attempts, correct, streak FROM concepts") == [
        (1, 0, 0)
    ]
    row = _rows(
        tmp_path / "memory.db",
        "SELECT tool_call_id, concept, options, answer, choice, explanation FROM mistakes",
    )
    assert row == [
        (
            "grade:a1",
            "极限",
            "[]",
            '{"text": "' + TEXT_ANSWER + '"}',
            '{"text": "我的证明"}',
            "命中 2 个采分点，最该补「结论」这一条。",
        )
    ]

    mistakes = client.get("/learning/mistakes").json()["mistakes"]
    assert [(item["concept"], item["options"]) for item in mistakes] == [("极限", [])]
    assert mistakes[0]["answer"] == {"text": TEXT_ANSWER}
    assert mistakes[0]["choice"] == {"text": "我的证明"}
    # 批改产生的错题带着题库的题目 id，「再批一次」不用按题干搜。
    assert mistakes[0]["question_id"] == "math2-2016-15"


def test_a_full_house_still_counts_as_mastery(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(
        tmp_path,
        _Replies(graded=_grade("hit", "hit", "hit")),
        memory_enabled=True,
        memory_path=tmp_path / "memory.db",
    )

    _grade_request(client)

    assert _rows(tmp_path / "memory.db", "SELECT attempts, correct FROM concepts") == [(1, 1)]
    assert _rows(tmp_path / "memory.db", "SELECT COUNT(*) FROM mistakes") == [(0,)]


def test_grading_without_learning_storage_still_works(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, _Replies())

    assert _grade_request(client).status_code == 200
    assert not (tmp_path / "memory.db").exists()


def test_too_frequent_grading_on_the_same_question_gets_429(tmp_path: Path) -> None:
    _seed(tmp_path)
    now = [100.0]
    client = _client(tmp_path, _Replies())
    client.app.state.grade_limiter = grading.QuestionLimiter(  # type: ignore[attr-defined]
        grading.GRADE_MIN_INTERVAL, lambda: now[0]
    )

    assert _grade_request(client, attempt_id="a1").status_code == 200
    now[0] += grading.GRADE_MIN_INTERVAL - 0.1
    assert _grade_request(client, attempt_id="a2").status_code == 429
    # 别的题不受影响。
    assert (
        client.post(
            "/bank/grade", json={"question_id": "math2-2016-16", "attempt_id": "b1", "text": "面积"}
        ).status_code
        == 200
    )
    now[0] += 0.2
    assert _grade_request(client, attempt_id="a3").status_code == 200


def test_a_slow_grade_gives_up(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import asyncio

    _seed(tmp_path)
    monkeypatch.setattr(grading, "GRADE_TIMEOUT", 0.05)

    async def slow(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        await asyncio.sleep(1)
        return ModelResponse(parts=[ToolCallPart("final_result", _grade())])

    client = _client(tmp_path, _Replies())
    client.app.state.services = dataclasses.replace(  # type: ignore[attr-defined]
        client.app.state.services,  # type: ignore[attr-defined]
        tutor_agent=Agent(FunctionModel(slow), deps_type=type(None)),
    )

    response = _grade_request(client)

    assert response.status_code == 503
    assert "超时" in response.json()["detail"]


def test_a_broken_model_is_503(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, _Replies(rubric=RuntimeError("boom"), graded=RuntimeError("boom")))

    assert _grade_request(client).status_code == 503


def test_rating_follows_the_score_ratio() -> None:
    assert grading.outcome(8.0, 10.0) == (True, grading.fsrs.Rating.GOOD)
    assert grading.outcome(5.0, 10.0) == (True, grading.fsrs.Rating.HARD)
    assert grading.outcome(4.9, 10.0) == (False, grading.fsrs.Rating.AGAIN)


@pytest.mark.parametrize(
    "phrase", ["采分点", "同义改写", "参考答案不是唯一答案", "照抄材料", "结合材料"]
)
def test_the_rubric_prompt_asks_for_scoring_points(phrase: str) -> None:
    assert phrase in grading.RUBRIC_INSTRUCTIONS


@pytest.mark.parametrize("phrase", ["采分点", "同义改写", "partial", "照抄材料", "字面相似度"])
def test_the_grading_prompt_forbids_literal_matching(phrase: str) -> None:
    assert phrase in grading.GRADING_INSTRUCTIONS


def test_the_fallback_rubric_splits_the_reference_answer(tmp_path: Path) -> None:
    _seed(tmp_path)
    store = BankStore(tmp_path / "bank.db", tmp_path / "bank-assets")
    question = store.question("math2-2016-15")
    assert question is not None

    rubric = grading.fallback_rubric(question)

    assert rubric.total == 10.0
    assert sum(step.max for step in rubric.steps) == pytest.approx(10.0)
    assert len(rubric.steps) == 3
    assert rubric.steps[0].title == "采分点 1"
    assert "先取 ε>0" in rubric.steps[0].criteria


def test_a_judged_choice_attempt_is_archived(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, _Replies())
    body = {"question_id": "math2-2016-17", "attempt_id": "c1", "choice": 2, "elapsed_ms": 500}

    assert client.post("/bank/attempts", json=body).status_code == 200
    assert client.post("/bank/attempts", json=body).status_code == 200

    assert _rows(tmp_path / "bank.db", "SELECT id, mode, choice, correct FROM attempts") == [
        ("c1", "practice", "[2]", 1)
    ]


def test_rubrics_can_be_edited_and_regenerated(tmp_path: Path) -> None:
    _seed(tmp_path)
    replies = _Replies(graded=_grade("hit", "partial"))
    client = _client(tmp_path, replies)

    assert client.get("/bank/rubrics/math2-2016-15").status_code == 404
    manual = {
        "steps": [
            {"title": "概念", "max": 2, "criteria": "说清定义"},
            {"title": "证明", "max": 8, "criteria": "完整证明"},
        ],
        "total": 10,
        "notes": "",
    }
    saved = client.put("/bank/rubrics/math2-2016-15", json={"rubric": manual})

    assert saved.status_code == 200
    assert saved.json()["source"] == "manual"
    assert client.get("/bank/rubrics/math2-2016-15").json()["rubric"]["total"] == 10

    # 管理员改过的评分表，批改时直接用。
    _grade_request(client)
    assert replies.rubric_calls == 0
    assert "概念" in replies.prompts[-1]

    broken = {"steps": [{"title": "a", "max": 3, "criteria": "x"}], "total": 10, "notes": ""}
    assert client.put("/bank/rubrics/math2-2016-15", json={"rubric": broken}).status_code == 422
    assert client.put("/bank/rubrics/math2-2016-15", json={}).status_code == 422
    assert client.put("/bank/rubrics/math2-2016-17", json={"rubric": manual}).status_code == 422
    assert client.get("/bank/rubrics/math2-2016-17").status_code == 422
    assert client.put("/bank/rubrics/nope", json={"rubric": manual}).status_code == 404

    regenerated = client.put("/bank/rubrics/math2-2016-15", json={"regenerate": True})
    assert regenerated.status_code == 200
    assert regenerated.json()["source"] == "ai"
    assert replies.rubric_calls == 1


def test_attempts_and_rubrics_survive_reopening_the_bank(tmp_path: Path) -> None:
    _seed(tmp_path)
    store = BankStore(tmp_path / "bank.db", tmp_path / "bank-assets")
    store.save_rubric("math2-2016-15", RUBRIC, "ai")
    attempt = Attempt(
        id="a1",
        question_id="math2-2016-15",
        mode="practice",
        choice=None,
        text="我的证明",
        image_path=None,
        elapsed_ms=1000,
        viewed_answer=False,
        correct=True,
        score=8.0,
        max_score=10.0,
        grade={"summary": "不错"},
        created_at="2026-12-02T00:00:00+00:00",
    )
    assert store.save_attempt(attempt)
    assert not store.save_attempt(attempt)  # 同一次作答重发不再写

    reopened = BankStore(tmp_path / "bank.db", tmp_path / "bank-assets")

    rubric = reopened.rubric("math2-2016-15")
    assert rubric is not None and rubric.source == "ai" and rubric.rubric["notes"]
    stored = reopened.attempt("a1")
    assert stored is not None
    assert (stored.id, stored.question_id, stored.mode, stored.choice) == (
        "a1",
        "math2-2016-15",
        "practice",
        None,
    )
    assert (stored.score, stored.correct, stored.grade) == (8.0, True, {"summary": "不错"})
