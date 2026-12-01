"""思维导图的大纲：模型用缩进文本给出，这里校验。前端按同样的规则宽松解析。"""

import re
from typing import Annotated

from pydantic import BaseModel, Field, field_validator

SHOW_MINDMAP = "show_mindmap"

INDENT = 2
MIN_NODES = 3
MAX_NODES = 60
MAX_DEPTH = 4
MAX_NODE_CHARS = 30
_BULLET = re.compile(r"^-(\s+|$)")


def validate_outline(outline: str) -> str:
    """每行一个节点，每级缩进 2 个空格，行首可带 `- `；违规时指出是第几行。"""
    count = 0
    previous = -1
    for number, raw in enumerate(outline.splitlines(), start=1):
        line = raw.rstrip()
        if not line.strip():
            continue
        body = line.lstrip(" ")
        spaces = len(line) - len(body)
        if "\t" in line or spaces % INDENT:
            raise ValueError(f"第 {number} 行：缩进必须是 {INDENT} 个空格的整数倍，且不能用制表符")
        depth = spaces // INDENT
        if count == 0 and depth != 0:
            raise ValueError(f"第 {number} 行：第一行必须是根节点，不能缩进")
        if count and depth == 0:
            raise ValueError(f"第 {number} 行：只能有一个根节点，其余节点要缩进到它下面")
        if depth > previous + 1:
            raise ValueError(f"第 {number} 行：缩进一次只能加深一级")
        if depth >= MAX_DEPTH:
            raise ValueError(f"第 {number} 行：最多 {MAX_DEPTH} 级（含根），请合并或拆开")
        text = _BULLET.sub("", body).strip()
        if not text:
            raise ValueError(f"第 {number} 行：节点文字为空")
        if len(text) > MAX_NODE_CHARS:
            raise ValueError(f"第 {number} 行：节点文字超过 {MAX_NODE_CHARS} 字，请写成短语")
        count += 1
        previous = depth
    if not MIN_NODES <= count <= MAX_NODES:
        raise ValueError(f"节点共 {count} 个，应为 {MIN_NODES}–{MAX_NODES} 个")
    return outline


class MindmapInput(BaseModel):
    title: Annotated[str, Field(min_length=1, max_length=40)]
    outline: str = Field(
        min_length=1,
        max_length=3000,
        description="缩进大纲：每行一个节点，每级缩进 2 个空格；第一行是唯一的根",
    )

    _valid_outline = field_validator("outline")(validate_outline)
