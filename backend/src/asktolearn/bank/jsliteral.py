"""只认识题库那种写法的小 JS 字面量解析器：不执行代码，不依赖 Node。

`data2016.js` 里是 `PAPERS['2016-2'] = [Q(1, '高数', ..., R`...`), ...]`。为了能在单题
出错时跳过而不是整份失败，`array_elements` 先按数组元素切段，调用方逐段 `parse_value`。

只支持 R 模板（String.raw）和普通字符串；遇到 `${}` 插值、函数表达式等不认识的语法抛
`JsParseError`。普通反引号模板也按原始字符串读，题库里没有不带 R 的模板。
"""

import re
from dataclasses import dataclass
from typing import Any

_IDENT = re.compile(r"[A-Za-z_$][\w$]*")
_NUMBER = re.compile(r"-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?")
_WHITESPACE = " \t\r\n\f\v\u00a0\u3000"
_KEYWORDS: dict[str, Any] = {"true": True, "false": False, "null": None, "undefined": None}
_HEX = set("0123456789abcdefABCDEF")
_ESCAPES = {
    "n": "\n",
    "t": "\t",
    "r": "\r",
    "b": "\b",
    "f": "\f",
    "v": "\v",
    "0": "\0",
    "\\": "\\",
    "'": "'",
    '"': '"',
    "`": "`",
    "/": "/",
}


class JsParseError(Exception):
    def __init__(self, message: str, position: int) -> None:
        super().__init__(f"{message}（第 {position} 个字符）")
        self.position = position


@dataclass(frozen=True)
class JsCall:
    name: str
    args: tuple[Any, ...]


class _Scanner:
    def __init__(self, text: str) -> None:
        self.text = text

    def skip(self, pos: int) -> int:
        """跳过空白和注释。"""
        text = self.text
        while pos < len(text):
            char = text[pos]
            if char in _WHITESPACE:
                pos += 1
            elif text.startswith("//", pos):
                end = text.find("\n", pos)
                pos = len(text) if end < 0 else end + 1
            elif text.startswith("/*", pos):
                end = text.find("*/", pos + 2)
                if end < 0:
                    raise JsParseError("注释没有结束", pos)
                pos = end + 2
            else:
                break
        return pos

    def string(self, pos: int) -> tuple[str, int]:
        text = self.text
        quote = text[pos]
        pos += 1
        out: list[str] = []
        while pos < len(text):
            char = text[pos]
            if char == "\\":
                pos += 1
                if pos >= len(text):
                    raise JsParseError("字符串没有结束", pos)
                escape = text[pos]
                if escape == "\n":
                    pos += 1
                elif escape in ("u", "x"):
                    size = 4 if escape == "u" else 2
                    digits = text[pos + 1 : pos + 1 + size]
                    # 坏的转义要当解析错误：抛 ValueError 会穿出单题容错，整次导入都中断。
                    if len(digits) != size or any(digit not in _HEX for digit in digits):
                        raise JsParseError(f"\\{escape} 转义不合法", pos)
                    out.append(chr(int(digits, 16)))
                    pos += 1 + size
                elif escape in _ESCAPES:
                    out.append(_ESCAPES[escape])
                    pos += 1
                else:
                    out.append(escape)
                    pos += 1
                continue
            if char == quote:
                return "".join(out), pos + 1
            if char == "\n":
                raise JsParseError("字符串里不能直接换行", pos)
            out.append(char)
            pos += 1
        raise JsParseError("字符串没有结束", pos)

    def template(self, pos: int) -> tuple[str, int]:
        """`text[pos]` 是反引号。按 String.raw 处理：反斜杠原样保留。"""
        text = self.text
        pos += 1
        out: list[str] = []
        while pos < len(text):
            char = text[pos]
            if char == "\\" and pos + 1 < len(text):
                following = text[pos + 1]
                if following == "`":
                    # String.raw 保留反斜杠：\` 是反斜杠加反引号两个字符。
                    out.append("\\`")
                else:
                    out.append(char)
                    out.append(following)
                pos += 2
                continue
            if char == "`":
                return "".join(out), pos + 1
            if char == "$" and text.startswith("${", pos):
                raise JsParseError("模板里不支持 ${} 插值", pos)
            out.append(char)
            pos += 1
        raise JsParseError("字符串没有结束", pos)

    def value(self, pos: int) -> tuple[Any, int]:
        pos = self.skip(pos)
        text = self.text
        if pos >= len(text):
            raise JsParseError("内容意外结束", pos)
        char = text[pos]
        if char == "[":
            return self.array(pos)
        if char == "{":
            return self.object(pos)
        if char == "`":
            return self.template(pos)
        if char == "R" and text.startswith("R`", pos):
            return self.template(pos + 1)
        if char in "\"'":
            return self.string(pos)
        if char.isdigit() or char == "-" or char == ".":
            return self.number(pos)
        if char.isalpha() or char in "_$":
            return self.identifier(pos)
        raise JsParseError(f"不认识的字符 {char!r}", pos)

    def number(self, pos: int) -> tuple[float | int, int]:
        match = _NUMBER.match(self.text, pos)
        if match is None:
            raise JsParseError("这里不是数字", pos)
        literal = match.group(0)
        end = match.end()
        if any(marker in literal for marker in ".eE"):
            return float(literal), end
        return int(literal), end

    def identifier(self, pos: int) -> tuple[Any, int]:
        match = _IDENT.match(self.text, pos)
        if match is None:
            raise JsParseError("这里不是标识符", pos)
        name = match.group(0)
        end = match.end()
        after = self.skip(end)
        if after >= len(self.text) or self.text[after] != "(":
            if name in _KEYWORDS:
                return _KEYWORDS[name], end
            return name, end
        args: list[Any] = []
        pos = self.skip(after + 1)
        while True:
            pos = self.skip(pos)
            if pos >= len(self.text):
                raise JsParseError("调用的括号没有闭合", pos)
            if self.text[pos] == ")":
                return JsCall(name, tuple(args)), pos + 1
            item, pos = self.value(pos)
            args.append(item)
            pos = self.skip(pos)
            if pos >= len(self.text):
                raise JsParseError("调用的括号没有闭合", pos)
            if self.text[pos] == ",":
                pos += 1
            elif self.text[pos] == ")":
                return JsCall(name, tuple(args)), pos + 1
            else:
                raise JsParseError("参数之间缺少逗号", pos)

    def array(self, pos: int) -> tuple[list[Any], int]:
        items: list[Any] = []
        pos = self.skip(pos) + 1
        while True:
            pos = self.skip(pos)
            if pos >= len(self.text):
                raise JsParseError("数组没有结束", pos)
            if self.text[pos] == "]":
                return items, pos + 1
            item, pos = self.value(pos)
            items.append(item)
            pos = self.skip(pos)
            if pos >= len(self.text):
                raise JsParseError("数组没有结束", pos)
            if self.text[pos] == ",":
                pos += 1
            elif self.text[pos] == "]":
                return items, pos + 1
            else:
                raise JsParseError("数组元素之间缺少逗号", pos)

    def object(self, pos: int) -> tuple[dict[str, Any], int]:
        items: dict[str, Any] = {}
        pos = self.skip(pos) + 1
        while True:
            pos = self.skip(pos)
            if pos >= len(self.text):
                raise JsParseError("对象没有结束", pos)
            if self.text[pos] == "}":
                return items, pos + 1
            if self.text[pos] in "\"'":
                key, pos = self.string(pos)
            else:
                match = _IDENT.match(self.text, pos)
                if match is None:
                    raise JsParseError("对象的键只能是字符串或标识符", pos)
                key = match.group(0)
                pos = match.end()
            pos = self.skip(pos)
            if pos >= len(self.text) or self.text[pos] != ":":
                raise JsParseError("对象的键后面缺少冒号", pos)
            value, pos = self.value(pos + 1)
            items[key] = value
            pos = self.skip(pos)
            if pos >= len(self.text):
                raise JsParseError("对象没有结束", pos)
            if self.text[pos] == ",":
                pos += 1
            elif self.text[pos] == "}":
                return items, pos + 1
            else:
                raise JsParseError("对象的项之间缺少逗号", pos)


def parse_value(text: str, start: int = 0) -> tuple[Any, int]:
    """解析 `start` 处的一个值，返回值和它后面的位置。"""
    return _Scanner(text).value(start)


def _skip_token(scanner: _Scanner, pos: int) -> int:
    """跳过字符串、模板（两者都可能含逗号和括号），只用于切分数组元素。"""
    text = scanner.text
    if text[pos] == "`":
        _, end = scanner.template(pos)
        return end
    if text.startswith("R`", pos):
        _, end = scanner.template(pos + 1)
        return end
    if text[pos] in "\"'":
        _, end = scanner.string(pos)
        return end
    return pos + 1


def array_elements(text: str, start: int) -> list[tuple[int, int]]:
    """返回 `start` 处数组的每个顶层元素的 (起点, 终点)，用来逐题容错解析。"""
    scanner = _Scanner(text)
    pos = scanner.skip(start)
    if pos >= len(text) or text[pos] != "[":
        raise JsParseError("这里不是数组", pos)
    pos += 1
    spans: list[tuple[int, int]] = []
    depth = 0
    begin = pos
    while True:
        pos = scanner.skip(pos)
        if pos >= len(text):
            raise JsParseError("数组没有结束", begin)
        char = text[pos]
        if char in "`\"'" or text.startswith("R`", pos):
            pos = _skip_token(scanner, pos)
            continue
        if char in "([{":
            depth += 1
            pos += 1
            continue
        if char in ")]}":
            if char == "]" and depth == 0:
                if text[begin:pos].strip():
                    spans.append((begin, pos))
                return spans
            depth -= 1
            pos += 1
            continue
        if char == "," and depth == 0:
            if text[begin:pos].strip():
                spans.append((begin, pos))
            pos += 1
            begin = pos
            continue
        pos += 1
