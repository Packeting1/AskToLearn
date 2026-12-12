"""两题短练。只向学生展示当前阶段可见的内容。"""

import json
from datetime import UTC, datetime
from typing import Literal, Self
from uuid import uuid4

from pydantic import BaseModel, Field, model_validator

from asktolearn.services.concepts import MAX_CONCEPT_CHARS, SLOW_MS
from asktolearn.services.exercises import QuizInput, shuffled_quiz_args


class Start(BaseModel):
    topic: str = Field(default="", max_length=MAX_CONCEPT_CHARS)
    excerpt: str = Field(default="", max_length=4000)
    source: str = Field(default="", max_length=140)
    demo: bool = False


class Exercise(QuizInput):
    hints: list[str] = Field(min_length=2, max_length=2)

    @model_validator(mode="after")
    def validate_content(self) -> Self:
        if len({s.strip() for s in self.options}) != len(self.options):
            raise ValueError("选项有重复")
        if any(not h.strip() or len(h) > 200 for h in self.hints):
            raise ValueError("每条提示应在 200 字以内")
        return self

    def shuffled(self, topic: str) -> Self:
        raw = self.model_dump()
        return self.model_validate({**(shuffled_quiz_args(raw) or raw), "concept": topic})


class Feedback(BaseModel):
    pattern: Literal["概念混淆", "公式记忆", "审题", "计算", "表达", "迁移", "证据不足", "思路正确"]
    feedback: str = Field(min_length=1, max_length=400)


class Transfer(Feedback):
    exercise: Exercise


class Report(Feedback):
    next_step: str = Field(min_length=1, max_length=180)


class Answer(BaseModel):
    choice: int = Field(ge=0, le=4)
    elapsed_ms: int = Field(ge=0, le=86_400_000)
    changes: int = Field(ge=0, le=10000)
    level: int = Field(ge=0, le=2)
    confidence: Literal["guess", "unsure", "sure"] | None = None

    @property
    def supported(self) -> bool:
        return bool(
            self.level
            or self.changes
            or self.elapsed_ms > SLOW_MS
            or self.confidence in ("guess", "unsure")
        )


class Round(BaseModel):
    exercise: Exercise
    attempt: Answer | None = None
    reasoning: str | None = None
    feedback: Feedback | None = None

    def visible(self) -> dict[str, object]:
        quiz = self.exercise
        data: dict[str, object] = {
            "question": quiz.question,
            "options": quiz.options,
            "hints": quiz.hints,
            "attempt": self.attempt.model_dump(exclude_none=True) if self.attempt else None,
        }
        if self.attempt:
            data["correct"] = self.attempt.choice == quiz.answer
        if self.feedback:
            data.update(
                answer=quiz.answer,
                explanation=quiz.explanation,
                feedback=self.feedback,
                reasoning=self.reasoning,
            )
        return data


class Drill(BaseModel):
    id: str = Field(default_factory=lambda: uuid4().hex)
    version: int = 0
    started: datetime = Field(default_factory=lambda: datetime.now(UTC))
    topic: str
    source: str
    excerpt: str = ""
    rounds: list[Round]
    next_step: str = ""
    demo: bool = False
    self_review: bool = False

    def visible(self) -> dict[str, object]:
        return {
            **self.model_dump(exclude={"excerpt", "rounds"}),
            "rounds": [r.visible() for r in self.rounds],
        }

    def evidence(self, reasoning: str) -> str:
        rounds: list[dict[str, object]] = []
        for item in self.rounds:
            quiz = item.exercise
            attempt = item.attempt
            if attempt:
                rounds.append(
                    {
                        "question": quiz.question,
                        "answer": quiz.options[quiz.answer],
                        "choice": quiz.options[attempt.choice],
                        "correct": attempt.choice == quiz.answer,
                        "hints": quiz.hints[: attempt.level],
                        "changes": attempt.changes,
                        "elapsed_ms": attempt.elapsed_ms,
                        "confidence": attempt.confidence,
                        "reasoning": item.reasoning if item.feedback else reasoning,
                    }
                )
        return json.dumps(
            {"topic": self.topic, "excerpt": self.excerpt, "rounds": rounds}, ensure_ascii=False
        )


def demo_exercise(transfer: bool = False) -> Exercise:
    return Exercise(
        concept="百分比变化",
        question="某商品降价 20% 后再涨价 20%，现价是原价的多少？"
        if transfer
        else "某班人数由 40 人增加到 50 人，增长了百分之几？",
        options=["96%", "100%", "104%"] if transfer else ["25%", "20%", "10%"],
        answer=0,
        explanation="设原价为 100，降价后是 80，再涨 20% 得 96。"
        if transfer
        else "增长了 10 人，以原来的 40 人为基数，10 ÷ 40 = 25%。",
        hints=["两次变化的基数一样吗？", "令原价为 100，先算出降价后的金额。"]
        if transfer
        else ["先想想增长率是相对于哪个时刻。", "用增加的人数除以变化前的人数。"],
    )
