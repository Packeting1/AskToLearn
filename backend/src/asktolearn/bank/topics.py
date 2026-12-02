"""考点同义归并：同一个考点在各来源里有多种写法，统计和掌握度会因此散开。

库里存的 `questions.topic` 一律不动；这里只算「归并后的名称」，查询时现算，规则改了不用重导入。
规则取保守：只抹平写法差异（全半角、标点、「的」「及其」、「与 / 和 / 、」），不碰词义——
「斜渐近线」和「斜渐近线计算」、「反常积分的敛散性」和「反常积分的收敛性」都是两个词条，不合并。
"""

import sqlite3
import unicodedata
from collections import defaultdict
from functools import lru_cache

# 连接词统一成「与」；「A及其B」就是「A的B」，和「的」一起去掉。
_JOINERS = str.maketrans({"和": "与", "、": "与", ",": "与", "&": "与"})
_FILLERS = ("以及", "与"), ("及其", ""), ("的", "")
# 「B+树」「C++」里的加号是名字的一部分，不能当标点抹掉。
_KEPT_SYMBOLS = "+#"
# 标点、空白、符号、控制字符都不参与比较。
_IGNORED_CATEGORIES = "PZSC"


@lru_cache(maxsize=4096)
def canonical(topic: str) -> str:
    """考点的归并键：写法不同、词义相同的考点得到同一个键。全是标点时退回原文，免得全并到空串。"""
    text = unicodedata.normalize("NFKC", topic).casefold()
    for old, new in _FILLERS:
        text = text.replace(old, new)
    text = text.translate(_JOINERS)
    key = "".join(
        char
        for char in text
        if char in _KEPT_SYMBOLS or unicodedata.category(char)[0] not in _IGNORED_CATEGORIES
    )
    return key or text.strip()


def display_names(rows: list[tuple[str, str, int]]) -> dict[tuple[str, str], str]:
    """(科目, 原始考点) → 展示名：同一归并键里题最多的写法，题数相同取更短、再按字典序。"""
    groups: dict[tuple[str, str], dict[str, int]] = defaultdict(dict)
    for subject, topic, questions in rows:
        variants = groups[(subject, canonical(topic))]
        variants[topic] = variants.get(topic, 0) + questions
    names: dict[tuple[str, str], str] = {}
    for (subject, _), variants in groups.items():
        shown = min(variants, key=lambda name: (-variants[name], len(name), name))
        for name in variants:
            names[(subject, name)] = shown
    return names


def attach(connection: sqlite3.Connection) -> sqlite3.Connection:
    """给这条连接装上两个 SQL 函数，查询里就能按归并后的考点匹配和分组，装不上就关掉连接再抛：

    - `topic_key(名字)`：归并键；
    - `topic_display(科目, 名字)`：词表里的展示名；不认识的名字原样返回，因为标签里
      还有「高数」这类不在词表里的大类。
    """
    try:
        rows = connection.execute(
            "SELECT subject, topic, SUM(questions) FROM topics GROUP BY subject, topic"
        ).fetchall()
    except sqlite3.Error:
        connection.close()
        raise
    names = display_names(
        [(str(subject), str(topic), int(count)) for subject, topic, count in rows]
    )

    def display(subject: str, topic: str) -> str:
        return names.get((subject, topic), topic)

    connection.create_function("topic_key", 1, canonical, deterministic=True)
    connection.create_function("topic_display", 2, display, deterministic=True)
    return connection
