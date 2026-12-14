"""题目与作答：ask_question / ask_student 的入参、前端提交的输出，以及它们在对话历史里的处理。

这两个工具由前端执行：模型发出调用，前端让学生作答，再把输出放进助手消息提交回来。
前端每轮都把整段历史（含工具输出）发回来，所以下面的处理都按整段历史重做，重复无害：
`record_answers` 记作答，`present_history` 把工具输出换成模型读得懂的话。
"""

import hashlib
import logging
import sqlite3
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from typing import Annotated, Any, Self, TypeVar

from pydantic import (
    BaseModel,
    Field,
    StrictInt,
    StringConstraints,
    ValidationError,
    model_validator,
)
from pydantic_ai.ui.vercel_ai.request_types import (
    DynamicToolOutputAvailablePart,
    DynamicToolUIPart,
    ToolOutputAvailablePart,
    ToolUIPart,
    UIMessage,
    UIMessagePart,
)

from asktolearn.bank.store import BankStore
from asktolearn.services import actions, bank_exercises
from asktolearn.services.bank_exercises import ASK_BANK_QUESTION
from asktolearn.services.learning import (
    MAX_CONCEPT_CHARS,
    MAX_PROFILE_CHARS,
    PROFILE_KEYS,
    LearningStore,
    QuizSnapshot,
)

logger = logging.getLogger(__name__)

ASK_QUESTION = "ask_question"
ASK_STUDENT = "ask_student"
VIEW_BOARD = "view_board"
SHOW_VISUAL = "show_visual"

# 限流要靠它认出"学生跳过了"：同一次对话里被跳过的画像项不再问。
STUDENT_SKIPPED = "学生选择以后再说，跳过了这个问题。"
BOARD_EMPTY = "画板里还没有内容。"
BOARD_OMITTED = "（之前看过的画板图片已省略。）"
BANK_UNAVAILABLE = "这道题库题现在取不到，没法判分；不要猜学生的对错。"

_OPTION_LABELS = "ABCDE"

Option = Annotated[str, Field(min_length=1, max_length=120)]
Concept = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_CONCEPT_CHARS)
]


class QuizInput(BaseModel):
    """ask_question 的入参。"""

    question: str = Field(min_length=1, max_length=400, description="题干，Markdown，公式用 LaTeX")
    options: list[Option] = Field(min_length=2, max_length=5)
    answer: int = Field(description="正确选项的下标，从 0 开始")
    explanation: str = Field(min_length=1, max_length=300, description="作答后展示给学生的解析")
    concept: Concept = Field(description="规范的知识点名，如“洛必达法则”")

    @model_validator(mode="after")
    def _answer_is_an_option(self) -> Self:
        if not 0 <= self.answer < len(self.options):
            raise ValueError(f"answer 必须是 0 到 {len(self.options) - 1} 之间的下标")
        return self


def shuffled_quiz_args(raw: object) -> dict[str, Any] | None:
    """把自编题的选项按题目内容稳定洗牌，正确项不留第一位。

    返回 None 表示不需要改（不是有效题、或是两道选项的题）。只改发给前端的 tool input，
    判分和历史记录都基于洗牌后的同一份 options / answer，模型看到的字母和学生看到的一致。
    """
    if not isinstance(raw, dict):
        return None
    try:
        quiz = QuizInput.model_validate(raw)
    except ValidationError:
        return None
    if len(quiz.options) < 3:
        return None

    seed = (quiz.question + "\0" + "\0".join(quiz.options)).encode()
    digest = hashlib.sha256(seed).digest()
    order = sorted(
        range(len(quiz.options)),
        key=lambda index: hashlib.sha256(digest + index.to_bytes(2, "big")).digest(),
    )
    if order[0] == quiz.answer:
        order[0], order[1] = order[1], order[0]

    return {
        **raw,
        "options": [quiz.options[index] for index in order],
        "answer": order.index(quiz.answer),
    }


class StudentQuestionInput(BaseModel):
    """ask_student 的入参。"""

    question: str = Field(min_length=1, max_length=200)
    options: list[Option] = Field(
        default_factory=list, max_length=5, description="0 个表示只收文字"
    )
    allow_text: bool = Field(default=False, description="除选项外，是否允许学生自己写")
    profile_key: str | None = Field(default=None, description="答案要写进学生画像的哪一项")

    @model_validator(mode="after")
    def _can_be_answered(self) -> Self:
        if len(self.options) == 1:
            raise ValueError("options 要么留空，要么至少 2 项")
        if not self.options and not self.allow_text:
            raise ValueError("没有选项时 allow_text 必须为 true，否则学生没法回答")
        return self


class QuizAnswer(BaseModel):
    """前端提交的 ask_question 输出。对错不在里面：由服务端按题目里的 answer 判。"""

    choice: StrictInt | None = None
    elapsed_ms: StrictInt | None = Field(default=None, ge=0)


class StudentAnswer(BaseModel):
    choice: StrictInt | None = None
    text: str | None = None


_Model = TypeVar("_Model", bound=BaseModel)

_ToolPart = ToolUIPart | DynamicToolUIPart


def _lenient(model: type[_Model], value: object) -> _Model:
    """前端的输出不是预期的形状时当作什么都没填，不让一条坏数据挡住整个请求。"""
    try:
        return model.model_validate(value)
    except ValidationError:
        return model()


def _tool_name(part: _ToolPart) -> str:
    return (
        part.tool_name if isinstance(part, DynamicToolUIPart) else part.type.removeprefix("tool-")
    )


def _tool_parts(message: UIMessage, name: str) -> Iterator[_ToolPart]:
    for part in message.parts:
        if isinstance(part, ToolUIPart | DynamicToolUIPart) and _tool_name(part) == name:
            yield part


def _output(part: _ToolPart) -> tuple[bool, Any]:
    if isinstance(part, ToolOutputAvailablePart | DynamicToolOutputAvailablePart):
        return True, part.output
    return False, None


@dataclass(frozen=True)
class GradedQuiz:
    quiz: QuizInput
    choice: int | None  # None：跳过
    elapsed_ms: int | None

    @property
    def correct(self) -> bool:
        return self.choice == self.quiz.answer


def grade(part: _ToolPart) -> GradedQuiz | None:
    """服务端判对错。题目数据不完整（还在生成、客户端发来的不对）时返回 None。

    没有输出、或选的下标不在选项里，都按跳过算。
    """
    try:
        quiz = QuizInput.model_validate(part.input)
    except ValidationError:
        return None
    answered, output = _output(part)
    answer = _lenient(QuizAnswer, output) if answered else QuizAnswer()
    choice = answer.choice
    if choice is not None and not 0 <= choice < len(quiz.options):
        choice = None
    return GradedQuiz(quiz, choice, answer.elapsed_ms)


def _option_text(options: Sequence[str], index: int) -> str:
    return f"{_OPTION_LABELS[index]}. {options[index]}"


def _quiz_result_text(graded: GradedQuiz) -> str:
    quiz = graded.quiz
    if graded.choice is None:
        return f"学生跳过了这道题（知识点：{quiz.concept}）。"
    chosen = _option_text(quiz.options, graded.choice)
    if graded.correct:
        verdict = f"学生选了 {chosen}，答对了。"
    else:
        verdict = (
            f"学生选了 {chosen}，答错了；正确答案是 {_option_text(quiz.options, quiz.answer)}。"
        )
    took = f"用时 {graded.elapsed_ms // 1000} 秒。" if graded.elapsed_ms is not None else ""
    return f"{verdict}知识点：{quiz.concept}。{took}"


def _student_question(part: _ToolPart) -> StudentQuestionInput | None:
    try:
        return StudentQuestionInput.model_validate(part.input)
    except ValidationError:
        return None


def _student_answer(part: _ToolPart) -> str | None:
    """学生答了什么（选项文字加自己写的）；跳过或没答是 None。"""
    answered, output = _output(part)
    answer = _lenient(StudentAnswer, output) if answered else StudentAnswer()
    question = _student_question(part)
    options = question.options if question else []
    chosen = None
    if answer.choice is not None and 0 <= answer.choice < len(options):
        chosen = options[answer.choice]
    written = (answer.text or "").strip() or None
    return "，".join(item for item in (chosen, written) if item) or None


def summary_line(part: _ToolPart) -> str | None:
    """压缩历史时留给摘要的一行：做过题、问过学生，是掌握情况和了解程度的证据。"""
    name = _tool_name(part)
    if name == ASK_QUESTION and (graded := grade(part)) is not None:
        outcome = "跳过" if graded.choice is None else "选对" if graded.correct else "选错"
        return f"出过题（概念：{graded.quiz.concept}，学生{outcome}）"
    if name == ASK_STUDENT and (question := _student_question(part)) is not None:
        return f"问过学生：{question.question}，答：{_student_answer(part) or '跳过'}"
    if name == ASK_BANK_QUESTION:
        return bank_exercises.summary_line(part.input, _output(part)[1])
    if name == actions.PROPOSE_ACTION:
        title = actions.title_of(part.input)
        if title is None:
            return None
        accepted = "学生接受了" if actions.is_accepted(_output(part)[1]) else "学生没接受"
        return f"建议过：{title}（{accepted}）"
    return None


def record_answers(
    messages: Sequence[UIMessage], learning: LearningStore | None, bank: BankStore | None = None
) -> None:
    """把历史里的作答记进学习库。记录失败只记日志，不影响回答。

    题目的作答每轮都会随历史重发，`record_quiz` 靠 `tool_call_id` 去重。
    ask_student 的答案写进画像没有这层保护，重发会盖掉学生后来在界面里改的值，
    所以只认最后一条消息：回答刚提交时，续跑的那一次请求里它在末尾。
    题库题（ask_bank_question）的答案要查 `bank`，记账用的 id 和 /bank/attempts 一致。
    """
    if learning is None or not messages:
        return
    try:
        for message in messages:
            for part in _tool_parts(message, ASK_QUESTION):
                graded = grade(part)
                if graded is None or graded.choice is None:
                    continue
                quiz = graded.quiz
                try:
                    learning.record_quiz(
                        part.tool_call_id,
                        quiz.concept,
                        graded.correct,
                        graded.elapsed_ms,
                        snapshot=QuizSnapshot(
                            quiz.question,
                            quiz.options,
                            quiz.answer,
                            graded.choice,
                            quiz.explanation,
                        ),
                    )
                except ValueError as error:
                    logger.warning("这道题的作答没记上：%s", error)
        for message in messages:
            for part in _tool_parts(message, ASK_BANK_QUESTION):
                answered, output = _output(part)
                graded = bank_exercises.grade(bank, part.input, output, answered)
                if graded is not None and graded.given:
                    bank_exercises.record_attempt(
                        learning,
                        graded.question,
                        graded.concept,
                        list(graded.given),
                        part.tool_call_id,
                        graded.elapsed_ms,
                    )
        for part in _tool_parts(messages[-1], ASK_STUDENT):
            question = _student_question(part)
            answer = _student_answer(part)
            if question and question.profile_key in PROFILE_KEYS and answer:
                learning.set_profile(question.profile_key, answer[:MAX_PROFILE_CHARS])
    except (sqlite3.Error, OSError):
        logger.warning("记录作答失败", exc_info=True)


def _present(part: UIMessagePart, *, current_round: bool, bank: BankStore | None) -> UIMessagePart:
    if not isinstance(part, ToolUIPart | DynamicToolUIPart):
        return part
    answered, output = _output(part)
    if not answered:
        return part
    name = _tool_name(part)
    text: str | None = None
    if name == ASK_QUESTION and (graded := grade(part)) is not None:
        text = _quiz_result_text(graded)
    elif name == ASK_BANK_QUESTION:
        graded_bank = bank_exercises.grade(bank, part.input, output, answered)
        text = (
            bank_exercises.result_text(graded_bank, bank)
            if graded_bank is not None
            else BANK_UNAVAILABLE
        )
    elif name == ASK_STUDENT:
        answer = _student_answer(part)
        text = f"学生回答：{answer}" if answer else STUDENT_SKIPPED
    elif name in (actions.PROPOSE_ACTION, "start_targeted_drill"):
        text = actions.result_text(output)
    elif name == VIEW_BOARD and isinstance(output, dict):
        fields: dict[str, Any] = output  # pyright: ignore[reportUnknownVariableType]
        if fields.get("empty") is True:
            text = BOARD_EMPTY
        elif fields.get("omitted") is True or (
            fields.get("kind") == "binary" and not current_round
        ):
            text = BOARD_OMITTED
    return part if text is None else part.model_copy(update={"output": text})


def present_history(
    messages: Sequence[UIMessage], bank: BankStore | None = None
) -> list[UIMessage]:
    """把前端提交的工具输出换成模型读得懂的话。

    作答结果由服务端判对错后写成一句话（所选项、对错、正确答案、知识点）。
    画板图片只在它被看的那一轮有用：此后的轮次换成占位，免得每轮都把整张图再发给模型。
    题库题要查库：把题干、材料、所选、对错和参考答案写给模型，它据此讲题。
    """
    last_user = max((i for i, m in enumerate(messages) if m.role == "user"), default=-1)
    presented: list[UIMessage] = []
    for index, message in enumerate(messages):
        if message.role != "assistant":
            presented.append(message)
            continue
        parts = [
            _present(part, current_round=index > last_user, bank=bank) for part in message.parts
        ]
        presented.append(message.model_copy(update={"parts": parts}))
    return presented
