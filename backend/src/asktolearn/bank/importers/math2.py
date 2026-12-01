"""数学二：kaoyan-math-site 每年一个 `data<年>.js`，只取 `PAPERS['<年>-2']`。

`Q(题号, 模块, 考点, 难度档, 星级, 题干, 选项, 答案, 解析)`；题库里没有分值字段，
按 `app.js` 的卷面结构（2021 起 22 题、之前 23 题）折算，每年都是 150 分。
"""

import re
from collections.abc import Iterator
from pathlib import Path

from asktolearn.bank.importers.base import ImportContext
from asktolearn.bank.jsliteral import JsCall, JsParseError, array_elements, parse_value
from asktolearn.bank.models import (
    ASSET_URL_PREFIX,
    ImportedPaper,
    ImportedQuestion,
    ImportedSection,
    as_list,
    as_str,
    parse_choice_letters,
    unique,
)

SOURCE_DIR = "3456038583-gif__kaoyan-math-site"
SUBJECT = "math2"
DURATION_MIN = 180

_ASSIGN = re.compile(r"PAPERS\[\s*'(\d{4})-2'\s*\]\s*=")
_FILE = re.compile(r"^data(\d{4})\.js$")
_FIG = re.compile(r"<fig>\s*([^<]+?)\s*</fig>")
_LINE_BREAK = re.compile(r"<br\s*/?>", re.IGNORECASE)
_NUMBER_HINT = re.compile(r"^\s*Q\(\s*(\d+)")

SECTION_TITLES = {"choice": "一、选择题", "fill": "二、填空题", "solution": "三、解答题"}


def kind_of(year: int, number: int) -> str:
    if year >= 2021:
        return "choice" if number <= 10 else "fill" if number <= 16 else "solution"
    return "choice" if number <= 8 else "fill" if number <= 14 else "solution"


def score_of(year: int, number: int) -> float:
    """按来源 `app.js` 的卷面结构折算分值。

    2021 起：选填各 5 分、第 17 题 10 分、其余解答题 12 分（合计 150）。
    之前：选填各 4 分、15–19 题 10 分、20–23 题 11 分（合计 150）。
    """
    if year >= 2021:
        if number <= 16:
            return 5.0
        return 10.0 if number == 17 else 12.0
    if number <= 14:
        return 4.0
    return 10.0 if number <= 19 else 11.0


def load(ctx: ImportContext, since: int) -> Iterator[ImportedPaper]:
    directory = ctx.path(SOURCE_DIR)
    if not directory.is_dir():
        ctx.warn(SUBJECT, None, SOURCE_DIR, "目录不存在，跳过数学二")
        return
    for path in sorted(directory.glob("data*.js")):
        match = _FILE.match(path.name)
        if match is None:
            continue
        year = int(match.group(1))
        if year < since:
            continue
        paper = _paper(ctx, path, year)
        if paper is not None:
            yield paper


def _paper(ctx: ImportContext, path: Path, year: int) -> ImportedPaper | None:
    relative = f"{SOURCE_DIR}/{path.name}"
    text = ctx.read_text(SUBJECT, relative)
    if text is None:
        return None
    assignment = _ASSIGN.search(text)
    if assignment is None:
        ctx.warn(SUBJECT, year, relative, f"没找到 PAPERS['{year}-2']")
        return None
    try:
        spans = array_elements(text, assignment.end())
    except JsParseError as error:
        ctx.warn(SUBJECT, year, relative, f"数学二数组解析失败：{error}")
        return None
    failed = 0
    questions: list[ImportedQuestion] = []
    for begin, end in spans:
        hint = _NUMBER_HINT.match(text[begin:end])
        where = f"第 {hint.group(1)} 题" if hint else "数组里的一个元素"
        try:
            value, _ = parse_value(text, begin)
            if not isinstance(value, JsCall) or value.name != "Q":
                raise ValueError("这里不是 Q(...) 调用")
            questions.append(_question(ctx, value, year))
        except (JsParseError, ValueError, TypeError, IndexError) as error:
            failed += 1
            ctx.warn(SUBJECT, year, where, f"解析失败：{error}")
    if not questions:
        ctx.warn(SUBJECT, year, relative, "这一年的数学二一道题都没解析出来")
        return None
    sections: list[ImportedSection] = []
    for kind in ("choice", "fill", "solution"):
        items = tuple(question for question in questions if question.kind == kind)
        if not items:
            continue
        sections.append(
            ImportedSection(
                title=SECTION_TITLES[kind],
                kind=kind,
                score=sum(score_of(year, question.number) for question in items),
                questions=items,
            )
        )
    return ImportedPaper(
        subject=SUBJECT,
        year=year,
        title=f"{year} 年全国硕士研究生招生考试数学（二）试题",
        score_total=sum(section.score or 0 for section in sections),
        duration_min=DURATION_MIN,
        source=relative,
        sections=tuple(sections),
        failed=failed,
    )


def _question(ctx: ImportContext, call: JsCall, year: int) -> ImportedQuestion:
    if len(call.args) < 9:
        raise ValueError(f"Q(...) 只有 {len(call.args)} 个参数")
    raw_number = call.args[0]
    if not isinstance(raw_number, int):
        raise ValueError("题号不是整数")
    number = raw_number
    module = as_str(call.args[1])
    topic = as_str(call.args[2])
    raw_stem = as_str(call.args[5])
    raw_options = call.args[6]
    raw_answer = as_str(call.args[7])
    raw_solution = as_str(call.args[8])
    kind = kind_of(year, number)
    stem, images = _stem_with_images(ctx, raw_stem, year, number)
    if not stem:
        raise ValueError("题干是空的")
    options = tuple(as_str(item) for item in as_list(raw_options))
    if kind == "choice":
        if not options:
            raise ValueError("选择题没有选项")
        indices = parse_choice_letters(raw_answer, len(options)) if raw_answer else []
        answer = {"choices": indices} if indices else {}
    else:
        answer = {"text": raw_answer} if raw_answer else {}
    return ImportedQuestion(
        number=number,
        kind=kind,
        stem=stem,
        options=options,
        answer=answer,
        score=score_of(year, number),
        solution=raw_solution.strip() or None,
        images=images,
        tags=unique([topic, module, "数学二"]),
        topic=topic or "数学二",
        source=f"{SOURCE_DIR}/data{year}.js#{year}-2-Q{number}",
        verify="single_source" if answer else "missing_answer",
    )


def _stem_with_images(
    ctx: ImportContext, raw: str, year: int, number: int
) -> tuple[str, tuple[str, ...]]:
    """`<fig>figs/...` 换成 Markdown 图片，`<br>` 换成换行。

    `<fig>` 里的路径相对题库站点目录（`figs/2016/m2-q4.png`），不是 qbank 根目录。
    """
    out: list[str] = []
    images: list[str] = []
    last = 0
    for match in _FIG.finditer(raw):
        out.append(raw[last : match.start()])
        relative = ctx.copy_asset(
            ctx.path(f"{SOURCE_DIR}/{match.group(1)}"), SUBJECT, year, number, f"第 {number} 题"
        )
        if relative is not None:
            images.append(relative)
            out.append(f"\n\n![图]({ASSET_URL_PREFIX}{relative})\n\n")
        last = match.end()
    out.append(raw[last:])
    text = _LINE_BREAK.sub("\n", "".join(out))
    return text.strip(), tuple(images)
