"""AI 的主动建议：受控动作白名单，以及前端交回的「接受 / 忽略」结果。

模型只能从白名单里挑一个动作，用 `propose_action` 交成一张建议卡；学生点「好」之后，
**前端**调用自己的界面函数打开对应的地方（学习、计划、真题、笔记本、个人资料、设置、
开始复习、出题、新会话）。后端不执行任何动作：这里既不开端口也不写库，只是入参校验和
把前端的结果翻成模型读得懂的一句话。

这样模型能到软件的各处去，但每一步都要学生点一下；没有任意脚本、没有不可逆操作。
"""

from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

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
}

MAX_ACTIONS = 2

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
Detail = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]


class ProposeActionInput(BaseModel):
    """`propose_action` 的入参：一张建议卡的全部内容。"""

    action: ActionName = Field(
        description="要打开的地方或要做的下一步，只能从白名单里选：" + "、".join(ACTIONS)
    )
    title: Title = Field(description="建议卡的标题，一句话说要做什么，不超过 40 字")
    detail: Detail = Field(description="为什么值得去、点了会发生什么，一两句，不超过 160 字")


ACCEPTED = "学生点了「好」，界面已经打开了那个地方（是界面打开的，不是你）。不要重复这条建议。"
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
