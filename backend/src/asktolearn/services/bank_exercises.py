"""ask_bank_question：真题出题。

和 ask_question 一样由前端执行：模型只给题目 id，前端按 id 从 /bank/questions/{id} 取题、
让学生作答，再把 `{choice, elapsed_ms}` 放进助手消息提交回来。对错由服务端按题库里的答案判，
不信客户端；前端作答时也会调 /bank/attempts，两边用同一个 `bank:<tool_call_id>` 记账，只记一次。
"""

import contextlib
import logging
import sqlite3
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Annotated, Any

from pydantic import BaseModel, Field, StrictInt, StringConstraints, ValidationError

from asktolearn.bank.models import SUBJECTS, Question, answer_choices
from asktolearn.bank.recommend import MAX_FOCUS
from asktolearn.bank.store import BankMissing, BankStore
from asktolearn.bank.text import history_text, letters
from asktolearn.services.learning import MAX_CONCEPT_CHARS, LearningStore, QuizSnapshot

logger = logging.getLogger(__name__)

ASK_BANK_QUESTION = "ask_bank_question"

Concept = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_CONCEPT_CHARS)
]


class BankQuestionInput(BaseModel):
    """ask_bank_question 的入参。"""

    question_id: str = Field(min_length=1, max_length=100, description="题库里的题目 id")
    concept: Concept | None = Field(
        default=None, description="题目没有考点时记进掌握度的知识点名，一般不用填"
    )


class BankAnswer(BaseModel):
    """前端提交的输出：多选是下标数组。对错不在里面。"""

    choice: StrictInt | list[StrictInt] | None = None
    elapsed_ms: StrictInt | None = Field(default=None, ge=0)


def concept_of(question: Question, hint: str | None = None) -> str:
    return (question.topic or hint or SUBJECTS.get(question.subject, question.subject))[
        :MAX_CONCEPT_CHARS
    ]


def weak_concepts(learning: LearningStore | None) -> list[str]:
    """该练的知识点名：正确率低的在前，到期的跟着；没有学习存储或读不出来就是空。"""
    if learning is None:
        return []
    try:
        found = [*learning.weak(MAX_FOCUS), *learning.due(MAX_FOCUS)]
    except (sqlite3.Error, OSError):
        logger.warning("读取薄弱知识点失败", exc_info=True)
        return []
    return list(dict.fromkeys(concept.display for concept in found))


def check_askable(question: Question | None) -> str | None:
    """能不能出给学生；不能时返回原因，让模型改。"""
    if question is None or question.retired:
        return "题库里没有这道题（或已作废），先用 search_questions 找一道。"
    if not answer_choices(question.answer):
        return (
            "这道题不是带参考答案的选择题，不能这样出；"
            "换一道选择题，或用 search_questions 取全文讲。"
        )
    if not question.options:
        return "这道题的选项在原图里，没法在对话里作答；换一道。"
    return None


def snapshot_of(
    *,
    stem: str,
    options: Sequence[str],
    explanation: str,
    given: Sequence[int],
    correct_choices: Sequence[int],
) -> QuizSnapshot | None:
    """错题本里的快照只收单选格式；多选题、选项数对不上的一律不存（只记掌握度）。"""
    if len(given) != 1 or len(correct_choices) != 1:
        return None
    return QuizSnapshot(
        question=stem,
        options=list(options),
        answer=correct_choices[0],
        choice=given[0],
        explanation=explanation,
    )


def record_attempt(
    learning: LearningStore | None,
    question: Question,
    concept: str,
    given: list[int],
    attempt_id: str,
    elapsed_ms: int | None,
) -> bool:
    """记掌握度；答错的单选题再进错题本。学习存储关着时只判分，返回对错。"""
    correct_choices = answer_choices(question.answer)
    correct = set(given) == set(correct_choices)
    if learning is None:
        return correct
    snapshot = (
        None
        if correct
        else snapshot_of(
            stem=question.stem,
            options=question.options,
            explanation=question.explanation or question.solution or "",
            given=given,
            correct_choices=correct_choices,
        )
    )
    try:
        learning.record_quiz(
            f"bank:{attempt_id}",
            concept,
            correct,
            elapsed_ms,
            snapshot=snapshot,
            bank_snapshot=(question.id, question.stem, question.options, given, correct_choices),
        )
    except (sqlite3.Error, OSError, ValueError):
        logger.warning("题库作答没能记进学习存储", exc_info=True)
    return correct


@dataclass(frozen=True)
class GradedBank:
    question: Question
    given: tuple[int, ...]  # 空：跳过
    elapsed_ms: int | None
    concept: str

    @property
    def correct(self) -> bool:
        return set(self.given) == set(answer_choices(self.question.answer))


def lookup(bank: BankStore | None, question_id: object) -> Question | None:
    if bank is None or not isinstance(question_id, str):
        return None
    try:
        return bank.question(question_id)
    except BankMissing:
        return None
    except sqlite3.Error:
        logger.warning("读取题库失败", exc_info=True)
        return None


def grade(
    bank: BankStore | None, tool_input: object, output: object, answered: bool
) -> GradedBank | None:
    """题库里取不到题、或题没法判分时返回 None；没作答、选项不合法都按跳过算。"""
    try:
        wanted = BankQuestionInput.model_validate(tool_input)
    except ValidationError:
        return None
    question = lookup(bank, wanted.question_id)
    if question is None or not answer_choices(question.answer) or not question.options:
        return None
    answer = BankAnswer()
    if answered:
        with contextlib.suppress(ValidationError):
            answer = BankAnswer.model_validate(output)
    raw = [answer.choice] if isinstance(answer.choice, int) else answer.choice or []
    given = sorted(set(raw))
    correct_count = len(answer_choices(question.answer))
    if any(not 0 <= index < len(question.options) for index in given) or (
        correct_count == 1 and len(given) > 1
    ):
        given = []
    return GradedBank(
        question, tuple(given), answer.elapsed_ms, concept_of(question, wanted.concept)
    )


def result_text(graded: GradedBank, bank: BankStore | None) -> str:
    question = graded.question
    correct = letters(answer_choices(question.answer))
    if not graded.given:
        verdict = f"学生跳过了这道题；参考答案是 {correct}。"
    elif graded.correct:
        verdict = f"学生选了 {letters(graded.given)}，答对了。"
    else:
        verdict = f"学生选了 {letters(graded.given)}，答错了；参考答案是 {correct}。"
    if graded.elapsed_ms is not None and graded.given:
        verdict += f"用时 {graded.elapsed_ms // 1000} 秒。"
    section = None
    if bank is not None:
        try:
            section = bank.section(question.section_id)
        except (BankMissing, sqlite3.Error):
            section = None
    return history_text(question, section, verdict)


def summary_line(tool_input: object, output: Any) -> str | None:
    """压缩历史时留给摘要的一行；对错要查库，摘要里只写作答与否。"""
    try:
        wanted = BankQuestionInput.model_validate(tool_input)
    except ValidationError:
        return None
    try:
        answered = BankAnswer.model_validate(output).choice is not None
    except ValidationError:
        answered = False
    return f"出过真题 {wanted.question_id}（学生{'作答' if answered else '跳过'}）"
