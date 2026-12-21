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

# 建议显示在输入框上方的一行气泡里：越多越挤、越长越占地方，所以只留三条、每条一句短问题。
MAX_QUESTIONS = 3
MAX_QUESTION_CHARS = 18
# 没有对象的空指令（「举个例子」「为什么」）：学生点之前不知道要问什么，再短也不要。
VAGUE = frozenset(
    {
        "举个例子",
        "举个例子吧",
        "换个讲法",
        "换种说法",
        "再讲一遍",
        "再来一题",
        "有陷阱吗",
        "继续",
        "为什么",
        "还有吗",
        "详细点",
    }
)
# 送进去的对话：最近几条、每条截多长。
MAX_MESSAGES = 6
MAX_MESSAGE_CHARS = 1200
MAX_PROFILE_ITEMS = 4
MAX_CONCEPTS = 3

SUGGEST_INSTRUCTIONS = f"""\
你在帮一个考研学生想「他接下来可能想问什么」。
看最近的对话和学生画像，写出 3 个他很可能接着问的问题，用学生自己的口吻。
- 这些会显示成输入框上方一排很短的按钮：每条 5 到 {MAX_QUESTION_CHARS} 个字，
  是一句**单独拿出来也看得懂、且点得出具体对象**的短问题。
- 必须点到刚才讲的那个知识点 / 方法 / 公式的名字，例如「什么是洛必达法则」「泰勒展开怎么用」
  「极值和最值的区别」「这一步为什么能代换」。**不要**只写「举个例子」「为什么」「再来一题」
  「有陷阱吗」这种没有对象的空话——学生看不出点了会问什么。
- 不要编号、不要解释、不要写成带很多从句的长问句，也不要带问号以外的标点。
- 三条的方向要错开：一条追问细节或原因，一条要例子、反例或换个讲法（例如「洛必达的反例」
  「泰勒展开讲通俗点」），一条请你出题练习（例如「考我泰勒展开」）；每条都点出具体对象。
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
    """只留有用的问题：去掉空串、太短的空话、超长的和重复的，最多 MAX_QUESTIONS 条。"""
    seen: set[str] = set()
    kept: list[str] = []
    for question in questions:
        text = " ".join(question.split()).strip("？?。！! ")
        # 中文里的空格只是排版，比较「空话」时先抹掉。
        if not text or len(text) < 5 or len(text) > MAX_QUESTION_CHARS:
            continue
        if text.replace(" ", "") in VAGUE or text in seen:
            continue
        seen.add(text)
        kept.append(text)
        if len(kept) == MAX_QUESTIONS:
            break
    return kept
