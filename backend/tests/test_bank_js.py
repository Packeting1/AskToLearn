"""JS 字面量解析器：题库那种 `PAPERS['2016-2'] = [Q(...)]` 的写法。"""

from typing import Any, cast

import pytest

from asktolearn.bank.jsliteral import (
    JsCall,
    JsParseError,
    array_elements,
    parse_value,
)

# 和 data2016.js 同一种写法（内容是自己编的），用来验证 R 模板、注释、数组和单题容错。
SAMPLE = """
/* 2016 年真题：数学一、数学二、数学三 */
PAPERS['2016-1'] = [
  Q(1, '高数', '极限', '常规', 1, R`数学一 $x\\to0$`, null, R`$1$`, R`解析`)
];
PAPERS['2016-2'] = [
  Q(1, '高数', '无穷小阶的比较', '常规', 1,
    R`设 $x\\to0$，则（　　）．<br><fig>figs/2016/m2-q4.png</fig>`,
    [R`$a$`, R`$b$`, R`$c$`, R`$d$`], 'C',
    R`先比较 $x^{1/2}$ 与 $x$，故 C．`), // 行内注释
  Q(2, '线代', '矩阵', '常规', 2, R`矩阵 $\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}$`,
    [R`$1$`, R`$2$`], 'B', R`解析`),
  Q(9, '高数', '极限', '常规', 2, R`填空 $\\lim_{x\\to0}\\frac{\\sin x}{x}=$ ______．`,
    null, R`$1$`, R`重要极限`),
];
"""


def _second_paper_start() -> int:
    key = SAMPLE.index("PAPERS['2016-2']")
    return SAMPLE.index("[", SAMPLE.index("=", key) + 1)


def test_raw_templates_keep_backslashes_and_square_brackets() -> None:
    value, _ = parse_value(SAMPLE, _second_paper_start())
    questions = cast("list[Any]", value)
    assert len(questions) == 3
    first = questions[0]
    assert isinstance(first, JsCall) and first.name == "Q"
    stem = first.args[5]
    assert isinstance(stem, str)
    assert "$x\\to0$" in stem
    assert "<fig>figs/2016/m2-q4.png</fig>" in stem
    solution = first.args[8]
    assert isinstance(solution, str) and "x^{1/2}" in solution


def test_array_elements_splits_questions_and_ignores_commas_inside_strings() -> None:
    spans = array_elements(SAMPLE, _second_paper_start())
    assert len(spans) == 3
    numbers: list[Any] = []
    for begin, _end in spans:
        value, _ = parse_value(SAMPLE, begin)
        assert isinstance(value, JsCall)
        numbers.append(value.args[0])
    assert numbers == [1, 2, 9]


def test_comments_arrays_objects_and_numbers() -> None:
    text = """
    // 注释
    /* 块注释 */
    [ { a: 1, 'b': [2, 3.5, -4], c: null, d: true }, 'x\\'y', "z" ]
    """

    value, end = parse_value(text)

    assert value == [{"a": 1, "b": [2, 3.5, -4], "c": None, "d": True}, "x'y", "z"]
    assert text[end:].strip() == ""


def test_unknown_syntax_is_reported_with_a_position() -> None:
    with pytest.raises(JsParseError, match="插值"):
        parse_value("R`a${b}c`")
    with pytest.raises(JsParseError, match="没有结束"):
        parse_value("[ 'unterminated ]")
    with pytest.raises(JsParseError, match="不认识的字符"):
        parse_value("[ @ ]")


def test_bad_escapes_are_parse_errors_not_value_errors() -> None:
    # 坏转义必须变成 JsParseError：ValueError 会穿出单题容错，让整次导入中断。
    for text in ("['\\u12']", "['\\uZZZZ']", "['\\x1']"):
        with pytest.raises(JsParseError, match="转义"):
            parse_value(text)
    assert parse_value("['\\u4e2d\\x41']")[0] == ["中A"]


def test_a_broken_question_only_breaks_its_own_element() -> None:
    text = "PAPERS = [ Q(1, 'a'), Q(2 'x'), Q(3, 'c') ]"
    spans = array_elements(text, text.index("["))
    assert len(spans) == 3
    broken = 0
    for begin, _ in spans:
        try:
            parse_value(text, begin)
        except JsParseError:
            broken += 1
    assert broken == 1
