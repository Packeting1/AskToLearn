"""AI 的主动建议：受控动作白名单，以及前端交回的「接受 / 忽略」结果。

模型只能从白名单里挑一个动作，用 `propose_action` 交成一张建议卡；学生点「好」之后，
**前端**调用自己的界面函数打开对应的地方、把知识点加入复习、把回答收藏到笔记本。
后端不执行任何动作：这里既不开端口也不写库，只是入参校验和把前端的结果翻成模型读得懂的一句话。

建议可以带参数（年份、科目、考点、日期、页签、知识点、要收藏的原文），但只有对应动作用得上的
参数才会留下；这样模型能更具体地指向软件的某处，而每一步仍然要学生点一下。
"""

from datetime import date as Date
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, model_validator

from asktolearn.bank.models import BankSubject

PROPOSE_ACTION = "propose_action"

# 白名单：和前端 `lib/actions.ts` 的 ACTION_NAMES 一一对应，加动作要两边一起改。
ActionName = Literal[
    "open_learning",
    "open_plan",
    "open_bank",
    "open_notebook",
    "open_profile",
    "open_settings",
    "start_review",
    "start_quiz",
    "new_conversation",
    "add_review_concept",
    "bookmark_answer",
]

# 每个动作做什么：工具描述和提示词都从这里取，模型据此知道软件有哪些入口。
ACTIONS: dict[str, str] = {
    "open_learning": "打开「我的学习」的学情页：到期的复习、薄弱知识点、正确率",
    "open_plan": "打开「我的学习」里的学习计划页：今天要做的、逾期的、接下来的",
    "open_bank": "打开历年真题面板：练习、试卷、模拟考、命题规律",
    "open_notebook": "打开笔记本：他收藏过的回答片段",
    "open_profile": "打开个人资料：画像、学习分析、AI 的记忆、答题记录、试卷历史",
    "open_settings": "打开设置：后端地址、外观、朗读、画板、讲解细度",
    "start_review": "新开一个会话，按到期的知识点开始复习",
    "start_quiz": "新开一个会话，直接出题让他做",
    "new_conversation": "新开一个空会话（换个话题、重新整理思路）",
    "add_review_concept": (
        "把某个知识点加入今天的复习（学生点「好」后由界面写入，可在「我的学习」里删除）"
    ),
    "bookmark_answer": "把一段回答收藏到笔记本（学生点「好」后由界面保存，可在笔记本里删除）",
}

# 每个动作能用的参数；多填的参数会被丢掉，不报错。
ACTION_PARAMS: dict[str, tuple[str, ...]] = {
    "open_learning": ("tab",),
    "open_plan": ("date",),
    "open_bank": ("year", "subject", "topic", "kind", "question_id"),
    "open_notebook": ("concept",),
    "open_profile": ("tab",),
    "open_settings": ("tab",),
    "start_review": ("concepts",),
    "start_quiz": ("concept", "subject"),
    "new_conversation": (),
    "add_review_concept": ("concept",),
    "bookmark_answer": ("text",),
}

# 参数的含义和上限只写一份：工具描述、提示词和字段说明都从这里对齐。
PARAM_LABELS: dict[str, str] = {
    "year": "year（1990–2100）",
    "subject": "subject（politics、math2、english2、cs408）",
    "topic": "topic（考点，≤30 字）",
    "kind": "kind（题型，≤20 字）",
    "question_id": "question_id（题号，≤80 字）",
    "date": "date（YYYY-MM-DD）",
    "tab": "tab（页签，≤20 字）",
    "concept": "concept（一个知识点，≤30 字）",
    "concepts": "concepts（最多 10 个知识点，每个 ≤30 字）",
    "text": "text（要收藏的回答原文，≤1000 字）",
}


def describe_params(action: str) -> str:
    """动作可用的参数，工具描述和提示词共用。"""
    params = ACTION_PARAMS.get(action, ())
    return "、".join(PARAM_LABELS[name] for name in params) if params else "无"


MAX_ACTIONS = 2
MAX_CONCEPTS = 10
MAX_CONCEPT_CHARS = 30
MAX_TEXT_CHARS = 1000

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
Detail = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
Concept = Annotated[str, StringConstraints(strip_whitespace=True, max_length=MAX_CONCEPT_CHARS)]


class ProposeActionInput(BaseModel):
    """`propose_action` 的入参：一张建议卡的全部内容。

    参数都是可选的；只有和 `action` 相关的参数会保留，其余即使填了也当没填。
    """

    action: ActionName = Field(
        description="要打开的地方或要做的下一步，只能从白名单里选：" + "、".join(ACTIONS)
    )
    title: Title = Field(description="建议卡的标题，一句话说要做什么，不超过 40 字")
    detail: Detail = Field(description="为什么值得去、点了会发生什么，一两句，不超过 160 字")
    year: int | None = Field(
        default=None, ge=1990, le=2100, description="open_bank：真题年份，1990–2100"
    )
    subject: BankSubject | None = Field(
        default=None, description="open_bank / start_quiz：科目 politics、math2、english2、cs408"
    )
    topic: str | None = Field(default=None, max_length=30, description="open_bank：考点，≤30 字")
    kind: str | None = Field(
        default=None, max_length=20, description="open_bank：题型（single、choice 等），≤20 字"
    )
    question_id: str | None = Field(
        default=None, max_length=80, description="open_bank：题号，有就直接打开这道题，≤80 字"
    )
    date: Date | None = Field(default=None, description="open_plan：要滚到的日期，YYYY-MM-DD")
    tab: str | None = Field(
        default=None,
        max_length=20,
        description="open_learning / open_profile / open_settings：页签，≤20 字",
    )
    concept: Concept | None = Field(
        default=None,
        description="open_notebook / start_quiz / add_review_concept：一个知识点，≤30 字",
    )
    concepts: list[Concept] = Field(
        default_factory=list,
        max_length=MAX_CONCEPTS,
        description="start_review：要复习的知识点，最多 10 个，每个 ≤30 字",
    )
    text: str | None = Field(
        default=None,
        max_length=MAX_TEXT_CHARS,
        description="bookmark_answer：要收藏的回答原文，≤1000 字",
    )

    @model_validator(mode="after")
    def _keep_only_the_parameters_the_action_uses(self) -> "ProposeActionInput":
        allowed = ACTION_PARAMS[self.action]
        self.year = self.year if "year" in allowed else None
        self.subject = self.subject if "subject" in allowed else None
        self.topic = self.topic if "topic" in allowed else None
        self.kind = self.kind if "kind" in allowed else None
        self.question_id = self.question_id if "question_id" in allowed else None
        self.date = self.date if "date" in allowed else None
        self.tab = self.tab if "tab" in allowed else None
        self.concept = self.concept if "concept" in allowed else None
        self.concepts = self.concepts if "concepts" in allowed else []
        self.text = self.text if "text" in allowed else None
        return self


ACCEPTED = "学生点了「好」，界面已经打开或写入了（是界面做的，不是你）。不要重复这条建议。"
DECLINED = "学生没接受这条建议，不要再提同一件事。"


def is_accepted(output: object) -> bool:
    """前端交回的 `{accepted: bool}`；形状不对按没接受处理。"""
    if not isinstance(output, dict):
        return False
    values: dict[str, object] = output  # pyright: ignore[reportUnknownVariableType]
    return values.get("accepted") is True


def title_of(raw: object) -> str | None:
    """建议卡标题；入参还在流式、或者本来就不对时没有。"""
    if not isinstance(raw, dict):
        return None
    values: dict[str, object] = raw  # pyright: ignore[reportUnknownVariableType]
    title = values.get("title")
    return title if isinstance(title, str) and title else None


def result_text(output: object) -> str:
    """前端交回的接受 / 忽略翻成一句话，放进工具结果里发给模型。"""
    return ACCEPTED if is_accepted(output) else DECLINED


def label(action: str) -> str:
    return ACTIONS.get(action, action)
