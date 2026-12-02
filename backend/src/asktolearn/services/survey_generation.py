"""按科目让模型出问卷题目。生成不出来就返回 None，由调用方回退静态大纲。

问卷生成发生在 `POST /survey/sections` 的响应头之前，所以有超时；模型给的数量、选项、
id 任何一处不合格也整体放弃——半份问卷比静态大纲更难用。
"""

import logging
from typing import Literal

from pydantic import BaseModel, Field
from pydantic_ai import ModelSettings
from pydantic_ai.models import Model

from asktolearn.services import survey_catalog
from asktolearn.services.llm import run_once
from asktolearn.services.survey import (
    MAX_EXTRA_QUESTIONS,
    MAX_SCALE_QUESTIONS,
    MIN_SCALE_QUESTIONS,
    Question,
    Section,
    build_section,
)

logger = logging.getLogger(__name__)

GENERATION_TIMEOUT = 45.0

GENERATION_INSTRUCTIONS = f"""\
你在给备考研究生的学生设计一份科目自评问卷：学生按 0–4 给自己打分
（{survey_catalog.SCALE_HINT}），用来安排讲解难度和复习顺序。
- scale 题 {MIN_SCALE_QUESTIONS}–{MAX_SCALE_QUESTIONS} 道，按考研大纲的章节 / 考点顺序
  覆盖这一科的全部范围；topic 写规范的考点名（不超过 20 字），同一科内不重复。
- extra 至多 {MAX_EXTRA_QUESTIONS} 道，用来了解复习进度、用的资料、每天花的时间：
  kind 用 single / multi / text，选择题给 2–5 个选项。
- 题目文字简短，不超过 40 字；选项不超过 20 字。
- 不要问目标院校、考试时间这类已知的基本情况，只问这一科的内容。
"""


class _Topic(BaseModel):
    topic: str = Field(min_length=1, max_length=30)
    text: str = Field(min_length=1, max_length=60)


class _Extra(BaseModel):
    kind: Literal["single", "multi", "text"]
    text: str = Field(min_length=1, max_length=60)
    options: list[str] = Field(default_factory=list)


class _Generated(BaseModel):
    scale: list[_Topic]
    extra: list[_Extra] = []


def _prompt(subject: str) -> str:
    return "\n".join(
        (
            f"科目：{subject}",
            f"范围：{survey_catalog.SCOPE_NOTES[subject]}",
            f"大纲章节参考：{'、'.join(survey_catalog.CHAPTERS[subject])}",
        )
    )


def _section(subject: str, generated: _Generated) -> Section:
    """把模型输出变成一份校验过的分节；不合规抛 `ValueError`。"""
    _, _, prefix = survey_catalog.SPECS[subject]
    questions = [
        Question(
            id=survey_catalog.question_id(prefix, item.topic),
            text=item.text,
            kind="scale",
            hint=survey_catalog.SCALE_HINT,
            topic=item.topic,
        )
        for item in generated.scale
    ]
    questions.extend(
        Question(
            id=f"{prefix}-q{index + 1}",
            text=extra.text,
            kind=extra.kind,
            options=extra.options or None,
        )
        for index, extra in enumerate(generated.extra)
    )
    return build_section(subject, questions, "ai")


async def generate_section(
    model: Model | str | None, subject: str, *, model_settings: ModelSettings | None = None
) -> Section | None:
    """让模型按大纲出一节题目；模型报错、超时、输出不合格都返回 None。"""
    try:
        generated = await run_once(
            model,  # 建 Agent 也可能失败（模型标识不认识、缺密钥），同样要回退。
            instructions=GENERATION_INSTRUCTIONS,
            prompt=_prompt(subject),
            output_type=_Generated,
            model_settings=model_settings,
            max_wait=GENERATION_TIMEOUT,
        )
        return _section(subject, generated)
    except Exception as error:
        logger.warning("「%s」的问卷没生成出来，改用静态大纲：%s", subject, error)
        return None
