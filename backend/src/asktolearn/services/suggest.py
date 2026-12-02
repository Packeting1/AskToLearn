"""回答之后猜学生接下来想问什么：输入框上方那几颗建议问题。

输入是客户端最近的几轮对话加上服务端的画像 / 薄弱点。调用在回答结束后后台发出，用最低
思考档、单轮、无工具；慢一点或失败都不该打扰学生（前端直接不显示，也不报错）。
"""

import logging
from collections.abc import Sequence
from datetime import datetime

from pydantic import BaseModel, Field

from asktolearn.services.learning import LearningStore

logger = logging.getLogger(__name__)

# 一次给几条、每条多长：手机上排成两行还看得清，也不用横向滚。
MAX_QUESTIONS = 4
MAX_QUESTION_CHARS = 40
# 送进去的对话：最近几条、每条截多长。
MAX_MESSAGES = 6
MAX_MESSAGE_CHARS = 1200
MAX_PROFILE_ITEMS = 4
MAX_CONCEPTS = 3

SUGGEST_INSTRUCTIONS = f"""\
你在帮一个考研学生想「他接下来可能想问什么」。
看最近的对话和学生画像，写出 3 到 4 个他很可能接着问的问题，用学生自己的口吻。
- 每条不超过 {MAX_QUESTION_CHARS} 个字，像直接打出来的问句；不要编号、不要解释。
- 紧接刚才讲到的内容和没说透的地方：换个讲法再讲一遍、要个例子、要推导过程、出同类题、
  问适用范围或易错点。
- 至少一条和学生的薄弱知识点或考试目标有关；不要重复刚才已经回答过的问题。
- 不要问需要他先提供新信息的问题（比如「你的目标院校是什么」）。
- 学生没问过的科目、没学过的内容不要硬提。
"""


class Suggestions(BaseModel):
    """结构化输出：几条建议问题。"""

    questions: list[str] = Field(min_length=1, max_length=MAX_QUESTIONS)


def _clip(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[:limit] + "…"


def build_prompt(
    messages: Sequence[tuple[str, str]],
    learning: LearningStore | None = None,
    now: datetime | None = None,
) -> str:
    """拼输入：画像和薄弱点在前（决定问什么方向），最近的对话在后（决定从哪接）。

    读学习库失败只丢画像那一段，对话照常送；这里抛异常会让整次建议失败，不值得。
    """
    sections: list[str] = []
    if learning is not None:
        try:
            profile = [item for item in learning.profile() if item.value][:MAX_PROFILE_ITEMS]
            days = learning.days_left(now)
            weak = learning.weak(MAX_CONCEPTS, now)
            due = learning.due(MAX_CONCEPTS, now)
        except Exception as error:  # 建议只是锦上添花，读不到画像就只按对话猜
            logger.warning("读画像失败，追问建议只按对话生成：%s", error)
        else:
            lines = [f"- {item.label}：{_clip(item.value or '', 40)}" for item in profile]
            if days is not None and days >= 0:
                lines.append(f"- 距考试：{days} 天")
            if lines:
                sections.append("学生画像：\n" + "\n".join(lines))
            if weak:
                sections.append("薄弱知识点：" + "、".join(item.display for item in weak))
            if due:
                sections.append("到期待复习：" + "、".join(item.display for item in due))
    said = [
        f"{'学生' if role == 'user' else 'AI'}：{_clip(text, MAX_MESSAGE_CHARS)}"
        for role, text in messages[-MAX_MESSAGES:]
        if text.strip()
    ]
    if said:
        sections.append("最近的对话（最后一条是刚讲完的）：\n" + "\n".join(said))
    return "\n\n".join(sections) or "（没有可参考的对话）"


def clean(questions: Sequence[str]) -> list[str]:
    """去掉空串、超长的和重复的，最多留 MAX_QUESTIONS 条。"""
    seen: set[str] = set()
    kept: list[str] = []
    for question in questions:
        text = " ".join(question.split())
        if not text or len(text) > MAX_QUESTION_CHARS or text in seen:
            continue
        seen.add(text)
        kept.append(text)
        if len(kept) == MAX_QUESTIONS:
            break
    return kept
