"""题库的数据模型、题型和答案处理，导入、存储与接口共用。"""

from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any, Literal, cast

BankSubject = Literal["politics", "math2", "english2", "cs408"]

SUBJECTS: dict[str, str] = {
    "politics": "政治",
    "math2": "数学二",
    "english2": "英语二",
    "cs408": "计算机408",
}

# 题型取值：政治 single/multiple/analysis，数学二 choice/fill/solution，
# 英语二 cloze/reading/part_b/translation/writing_a/writing_b，408 single/comprehensive。
# 选择题的答案是一组选项下标，其余题型的答案是参考答案文字。
CHOICE_KINDS = frozenset({"single", "multiple", "choice", "cloze", "reading", "part_b"})

# ok：有答案、来源明确；single_source：只有一个来源；missing_answer：题干有、答案缺；
# manual：人工校对过，重新导入不覆盖。
Verify = Literal["missing_answer", "single_source", "ok", "manual"]
MarkKind = Literal["star", "unsure"]

# 题干里内嵌的配图用这个前缀的 Markdown 地址，客户端渲染时要补上后端地址。
ASSET_URL_PREFIX = "/bank/assets/"


def is_choice(kind: str) -> bool:
    return kind in CHOICE_KINDS


# JSON 里的形状都不可信，导入时统一走下面几个取值函数，省得每处都写 isinstance。
def as_object(value: object) -> dict[str, Any]:
    return cast("dict[str, Any]", value) if isinstance(value, dict) else {}


def as_list(value: object) -> list[Any]:
    return cast("list[Any]", value) if isinstance(value, list) else []


def as_str(value: object) -> str:
    return value if isinstance(value, str) else ""


def as_int(value: object) -> int | None:
    if isinstance(value, int) and not isinstance(value, bool):
        return value
    return None


def ordered_options(value: object) -> tuple[str, ...]:
    """选项对象按 A/B/C/D 的键排好；非字符串的值当成空选项，和原来逐项 as_str 一致。"""
    raw = as_object(value)
    return tuple(as_str(raw[key]) for key in sorted(raw))


def as_float(value: object) -> float | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return float(value)
    return None


def unique(values: Iterable[str]) -> tuple[str, ...]:
    """去掉空白、空串和重复项，保留顺序；标签和题号都用它整理。"""
    seen: set[str] = set()
    out: list[str] = []
    for value in values:
        text = " ".join(value.split())
        if text and text not in seen:
            seen.add(text)
            out.append(text)
    return tuple(out)


def answer_choices(answer: dict[str, Any]) -> tuple[int, ...]:
    """选择题的正确选项下标；文本题（答案是一段话）返回空。"""
    return tuple(
        index for index in map(as_int, as_list(answer.get("choices"))) if index is not None
    )


def parse_choice_letters(text: str, count: int) -> list[int]:
    """把 `B` / `ABD` / `A,C` 解析成选项下标；没有字母或超出选项数时报错。"""
    found = [char for char in text.upper() if "A" <= char <= "Z"]
    if not found:
        raise ValueError(f"答案里没有选项字母：{text!r}")
    indices = sorted({ord(char) - ord("A") for char in found})
    if count and indices[-1] >= count:
        raise ValueError(f"选项下标越界（{text}）：这道题只有 {count} 个选项")
    return indices


@dataclass(frozen=True)
class ImportedQuestion:
    """适配器解析出来的一道题。答案缺的时候 `answer` 是空字典。"""

    number: int
    kind: str
    stem: str
    options: tuple[str, ...] = ()
    answer: dict[str, Any] = field(default_factory=dict[str, Any])
    score: float | None = None
    explanation: str | None = None
    solution: str | None = None
    images: tuple[str, ...] = ()
    tags: tuple[str, ...] = ()
    topic: str = ""
    # 408 的章；其它科没有章节，留空。
    chapter: str | None = None
    source: str | None = None
    verify: str = "single_source"


@dataclass(frozen=True)
class ImportedSection:
    title: str
    kind: str
    score: float | None = None
    material: str | None = None
    instructions: str | None = None
    questions: tuple[ImportedQuestion, ...] = ()


@dataclass(frozen=True)
class ImportedPaper:
    subject: str
    year: int
    title: str
    score_total: float
    duration_min: int
    source: str
    sections: tuple[ImportedSection, ...]
    # 解析失败被跳过的题数，进导入报告。
    failed: int = 0

    @property
    def id(self) -> str:
        return f"{self.subject}-{self.year}"

    @property
    def questions(self) -> tuple[ImportedQuestion, ...]:
        return tuple(question for section in self.sections for question in section.questions)


@dataclass(frozen=True)
class PaperRow:
    id: str
    subject: str
    year: int
    title: str
    score_total: float | None
    duration_min: int | None
    source: str | None
    imported_at: str
    questions: int


@dataclass(frozen=True)
class PublicQuestion:
    """列表和试卷详情里的题：没有答案、解析、参考答案。"""

    id: str
    paper_id: str
    section_id: str
    subject: str
    year: int
    number: int
    kind: str
    score: float | None
    stem: str
    options: tuple[str, ...]
    images: tuple[str, ...]
    tags: tuple[str, ...]
    topic: str
    chapter: str | None
    verify: str
    retired: bool


@dataclass(frozen=True)
class Question(PublicQuestion):
    answer: dict[str, Any]
    explanation: str | None
    solution: str | None
    source: str | None


@dataclass(frozen=True)
class SectionRow:
    id: str
    idx: int
    title: str
    kind: str
    score: float | None
    material: str | None
    instructions: str | None
    questions: tuple[PublicQuestion, ...]


@dataclass(frozen=True)
class PaperDetail:
    paper: PaperRow
    sections: tuple[SectionRow, ...]


@dataclass(frozen=True)
class StatGroup:
    key: str
    questions: int
    score: float
    choice: int
    text: int


@dataclass(frozen=True)
class AnswerShare:
    answer: str
    questions: int


@dataclass(frozen=True)
class SubjectCoverage:
    subject: str
    years: tuple[int, ...]
    questions: int


@dataclass(frozen=True)
class TopicCount:
    """词表里一个考点和它的题数。"""

    topic: str
    questions: int


@dataclass(frozen=True)
class ChapterTopics:
    """词表里的一章；`chapter` 是空串表示这一科没有章节（平铺）。"""

    chapter: str
    topics: tuple[TopicCount, ...]


@dataclass(frozen=True)
class QuestionMark:
    question_id: str
    kind: MarkKind
    note: str | None
    created_at: str


@dataclass(frozen=True)
class StatSample:
    """参与统计的试卷数和题数（不含作废题）。样本太小时不能据此谈规律。"""

    papers: int
    questions: int


@dataclass(frozen=True)
class BankStats:
    sample: StatSample
    total: StatGroup
    groups: tuple[StatGroup, ...]
    answers: tuple[AnswerShare, ...]
    coverage: tuple[SubjectCoverage, ...]


@dataclass(frozen=True)
class Attempt:
    """一次作答。`choice` 是选择题的下标数组，`grade` 是批改结果（文本题才有）。"""

    id: str
    question_id: str
    mode: str
    choice: list[int] | None
    text: str | None
    image_path: str | None
    elapsed_ms: int | None
    viewed_answer: bool
    correct: bool | None
    score: float | None
    max_score: float | None
    grade: dict[str, Any] | None
    created_at: str
    exam_id: str | None = None


@dataclass(frozen=True)
class RubricRow:
    question_id: str
    rubric: dict[str, Any]
    source: str  # ai / fallback / manual
    created_at: str


@dataclass(frozen=True)
class PaperCounts:
    """导入报告用：一份试卷的题数、题型分布、缺答案数和素材数。"""

    id: str
    subject: str
    year: int
    title: str
    questions: int
    single: int
    multiple: int
    text: int
    missing_answer: int
    assets: int
    kinds: tuple[tuple[str, int], ...]
