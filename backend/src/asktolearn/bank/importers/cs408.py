"""408：单选来自 chiyunxian__408，综合题题干来自 1deaaa__22408，综合题答案来自 2157yy__408。

单选答案仍用 chiyunxian；2157yy 也收了 76 道单选，两边一致才标 `ok`，不一致只告警。
2026 年的综合题是回忆版，答案同样只有一个来源，所以标 `single_source`。
"""

import html
import json
import re
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

from asktolearn.bank.importers.base import ImportContext
from asktolearn.bank.models import (
    ASSET_URL_PREFIX,
    ImportedPaper,
    ImportedQuestion,
    ImportedSection,
    as_int,
    as_list,
    as_object,
    as_str,
    parse_choice_letters,
    unique,
)

SUBJECT = "cs408"
DURATION_MIN = 180
SOURCE_SINGLE = "chiyunxian__408/data/questions.json"
SOURCE_META = "chiyunxian__408/data/questions.js"
SOURCE_ANSWER = "2157yy__408/public/question-details.json"
PAPER_DIR = "1deaaa__22408/历年408真题"

_META_PREFIX = "window.__408_DATA__"
_HEADING = re.compile(
    r"^###\s*第\s*(\d+)\s*题\s*[（(]\s*(\d+(?:\.\d+)?)\s*分\s*[)）]\s*$", re.MULTILINE
)
_IMAGE = re.compile(r"!\[[^\]]*\]\(\s*([^)\s]+)\s*\)")
_YEAR_FILE = re.compile(r"^(\d{4})-408真题\.md$")

SINGLE_TITLE = "一、单项选择题"
SINGLE_INSTRUCTIONS = "第 1～40 题，每题 2 分，共 80 分。每题只有一个选项符合题目要求。"
COMPREHENSIVE_TITLE = "二、综合应用题"
COMPREHENSIVE_INSTRUCTIONS = "第 41～47 题，共 70 分。"


@dataclass(frozen=True)
class _Meta:
    points: dict[str, str]
    chapters: dict[str, str]
    books: dict[str, str]

    def label(self, mapping: dict[str, str], code: object) -> str:
        text = as_str(code)
        return mapping.get(text) or text


def load(ctx: ImportContext, since: int) -> Iterator[ImportedPaper]:
    singles = _singles(ctx, since)
    details = _details(ctx)
    answers = _answers(details)
    letters = _answer_letters(details)
    meta = _meta(ctx)
    years = set(singles)
    directory = ctx.path(PAPER_DIR)
    if directory.is_dir():
        for path in directory.glob("*-408真题.md"):
            match = _YEAR_FILE.match(path.name)
            if match is not None and int(match.group(1)) >= since:
                years.add(int(match.group(1)))
    else:
        ctx.warn(SUBJECT, None, PAPER_DIR, "目录不存在，408 综合题都导不进来")
    for year in sorted(years):
        paper = _paper(ctx, year, singles.get(year, []), answers, letters, meta)
        if paper is not None:
            yield paper


def _singles(ctx: ImportContext, since: int) -> dict[int, list[dict[str, Any]]]:
    raw = ctx.read_json(SUBJECT, SOURCE_SINGLE)
    if raw is None:
        return {}
    payload = as_list(raw)
    if not payload:
        ctx.warn(SUBJECT, None, SOURCE_SINGLE, "没有题目列表，408 单选导不进来")
        return {}
    grouped: dict[int, list[dict[str, Any]]] = {}
    for value in payload:
        item = as_object(value)
        year = as_int(item.get("year"))
        if year is not None and year >= since:
            grouped.setdefault(year, []).append(item)
    return grouped


def _details(ctx: ImportContext) -> list[dict[str, Any]]:
    raw = ctx.read_json(SUBJECT, SOURCE_ANSWER)
    if raw is None:
        return []
    payload = as_list(raw)
    if not payload:
        ctx.warn(SUBJECT, None, SOURCE_ANSWER, "没有答案列表，综合题都会缺答案")
    return [as_object(value) for value in payload]


def _answers(details: list[dict[str, Any]]) -> dict[str, str]:
    """2157yy 的综合题参考答案：id → answerText。"""
    answers: dict[str, str] = {}
    for item in details:
        identifier = as_str(item.get("id"))
        text = as_str(item.get("answerText")).strip()
        if identifier and text:
            answers[identifier] = text
    return answers


def _answer_letters(details: list[dict[str, Any]]) -> dict[str, str]:
    """同一份文件里的单选答案，只用来交叉核对，不进库。"""
    letters: dict[str, str] = {}
    for item in details:
        identifier = as_str(item.get("id"))
        choices = as_list(item.get("correctAnswers"))
        if len(choices) != 1:
            continue
        letter = as_str(choices[0]).strip().upper()
        if identifier and letter:
            letters[identifier] = letter
    return letters


def _meta(ctx: ImportContext) -> _Meta:
    text = ctx.read_text(SUBJECT, SOURCE_META)
    if text is None:
        return _Meta({}, {}, {})
    start = text.find(_META_PREFIX)
    brace = text.find("{", start) if start >= 0 else -1
    if brace < 0:
        return _Meta({}, {}, {})
    try:
        payload, _ = json.JSONDecoder().raw_decode(text, brace)
    except ValueError as error:
        ctx.warn(SUBJECT, None, SOURCE_META, f"知识点表解析失败：{error}")
        return _Meta({}, {}, {})
    data = as_object(payload)
    # 章挂在 books[].chapters 下，摊平后章和书的编号互不重复，可以共用一张表。
    books = _titles(data.get("books"))
    return _Meta(points=_titles(data.get("points")), chapters=books, books=books)


def _titles(entries: object) -> dict[str, str]:
    """`books` 用 name，`points` 用 title，章嵌在 books[].chapters 里。"""
    titles: dict[str, str] = {}
    for value in as_list(entries):
        entry = as_object(value)
        identifier = as_str(entry.get("id"))
        name = as_str(entry.get("title") or entry.get("name")).strip()
        if identifier and name:
            titles[identifier] = name
        for chapter_value in as_list(entry.get("chapters")):
            chapter = as_object(chapter_value)
            chapter_id = as_str(chapter.get("id"))
            chapter_title = as_str(chapter.get("title")).strip()
            if chapter_id and chapter_title:
                titles[chapter_id] = chapter_title
    return titles


def _paper(
    ctx: ImportContext,
    year: int,
    singles: list[dict[str, Any]],
    answers: dict[str, str],
    letters: dict[str, str],
    meta: _Meta,
) -> ImportedPaper | None:
    failed = 0
    sections: list[ImportedSection] = []
    questions: list[ImportedQuestion] = []
    for item in sorted(singles, key=_number):
        try:
            questions.append(_single(ctx, item, letters, meta))
        except (KeyError, TypeError, ValueError) as error:
            failed += 1
            ctx.warn(SUBJECT, year, f"第 {item.get('num')} 题", f"解析失败：{error}")
    if questions:
        sections.append(
            ImportedSection(
                title=SINGLE_TITLE,
                kind="single",
                score=sum(question.score or 0 for question in questions),
                instructions=SINGLE_INSTRUCTIONS,
                questions=tuple(questions),
            )
        )
    comprehensive, comprehensive_failed = _comprehensive(ctx, year, answers)
    failed += comprehensive_failed
    if comprehensive is not None:
        sections.append(comprehensive)
    if not sections:
        return None
    return ImportedPaper(
        subject=SUBJECT,
        year=year,
        title=f"{year} 年全国硕士研究生入学统一考试计算机学科专业基础综合试题",
        score_total=sum(section.score or 0 for section in sections),
        duration_min=DURATION_MIN,
        source=f"{SOURCE_SINGLE} + {PAPER_DIR}/{year}-408真题.md",
        sections=tuple(sections),
        failed=failed,
    )


def _number(item: dict[str, Any]) -> int:
    return as_int(item.get("num")) or 0


def _single(
    ctx: ImportContext, item: dict[str, Any], letters: dict[str, str], meta: _Meta
) -> ImportedQuestion:
    number = as_int(item.get("num"))
    if number is None:
        raise ValueError("没有题号")
    stem = as_str(item.get("stem")).strip()
    if not stem:
        raise ValueError("题干是空的")
    raw_options = as_object(item.get("options"))
    options = tuple(as_str(raw_options[key]) for key in sorted(raw_options))
    answer_letter = as_str(item.get("answer")).strip().upper()
    if not options and answer_letter:
        # 2009-04、2010-03、2017-08 的四个选项画在一张图里（imgs），源数据没有文字选项。
        # 补四个占位，学生看着题图选 A/B/C/D，答案下标才有地方落。
        options = tuple(f"{letter}（选项见图）" for letter in "ABCD")
    if answer_letter:
        indices = parse_choice_letters(answer_letter, len(options))
        answer: dict[str, Any] = {"choices": indices}
    else:
        answer = {}
    identifier = as_str(item.get("id"))
    if not answer:
        verify = "missing_answer"
    elif letters.get(identifier, "") == answer_letter:
        verify = "ok"
    elif identifier in letters:
        verify = "single_source"
        ctx.warn(
            SUBJECT,
            as_int(item.get("year")) or 0,
            f"第 {number} 题",
            f"单选答案和 2157yy 不一致：chiyunxian {answer_letter} / 2157yy {letters[identifier]}",
        )
    else:
        verify = "single_source"
    images: list[str] = []
    for name in map(as_str, as_list(item.get("imgs"))):
        # imgs 里的路径相对 chiyunxian__408 仓库根（assets/bok/...）。
        copied = ctx.copy_asset(
            ctx.path(f"chiyunxian__408/{name}"),
            SUBJECT,
            as_int(item.get("year")) or 0,
            number,
            f"第 {number} 题",
        )
        if copied is not None:
            images.append(copied)
    point = meta.label(meta.points, item.get("point")) or "408"
    chapter = meta.label(meta.chapters, item.get("chapter"))
    return ImportedQuestion(
        number=number,
        kind="single",
        stem=stem,
        options=options,
        answer=answer,
        score=2.0,
        images=tuple(images),
        tags=unique(
            [
                point,
                chapter,
                meta.label(meta.books, item.get("book")),
                "计算机408",
            ]
        ),
        topic=point,
        chapter=chapter or None,
        source=f"{SOURCE_SINGLE}#{identifier}",
        verify=verify,
    )


def _comprehensive(
    ctx: ImportContext, year: int, answers: dict[str, str]
) -> tuple[ImportedSection | None, int]:
    relative = f"{PAPER_DIR}/{year}-408真题.md"
    text = ctx.read_text(SUBJECT, relative)
    if text is None:
        return None, 0
    headings = list(_HEADING.finditer(text))
    failed = 0
    questions: list[ImportedQuestion] = []
    for index, match in enumerate(headings):
        number = int(match.group(1))
        if number <= 40:
            continue
        end = headings[index + 1].start() if index + 1 < len(headings) else len(text)
        body = text[match.end() : end].strip()
        try:
            questions.append(
                _comprehensive_question(ctx, year, number, float(match.group(2)), body, answers)
            )
        except ValueError as error:
            failed += 1
            ctx.warn(SUBJECT, year, f"第 {number} 题", f"解析失败：{error}")
    if not questions:
        return None, failed
    return (
        ImportedSection(
            title=COMPREHENSIVE_TITLE,
            kind="comprehensive",
            score=sum(question.score or 0 for question in questions),
            instructions=COMPREHENSIVE_INSTRUCTIONS,
            questions=tuple(questions),
        ),
        failed,
    )


def _comprehensive_question(
    ctx: ImportContext,
    year: int,
    number: int,
    score: float,
    body: str,
    answers: dict[str, str],
) -> ImportedQuestion:
    if not body:
        raise ValueError("题干是空的")
    stem, images = _stem_with_images(ctx, year, number, body)
    identifier = f"{year}-{number:02d}"
    answer_text = answers.get(identifier, "")
    return ImportedQuestion(
        number=number,
        kind="comprehensive",
        stem=stem,
        answer={"text": answer_text} if answer_text else {},
        score=score,
        images=images,
        tags=unique(["综合应用题", "计算机408"]),
        topic="综合应用题",
        source=f"{PAPER_DIR}/{year}-408真题.md#第 {number} 题；答案 {SOURCE_ANSWER}#{identifier}",
        verify="single_source" if answer_text else "missing_answer",
    )


def _stem_with_images(
    ctx: ImportContext, year: int, number: int, body: str
) -> tuple[str, tuple[str, ...]]:
    stem = html.unescape(body)
    images: list[str] = []
    copied_by_name: dict[str, str] = {}

    def replace(match: re.Match[str]) -> str:
        name = match.group(1)
        copied = copied_by_name.get(name)
        if copied is None:
            copied = (
                ctx.copy_asset(
                    ctx.path(f"{PAPER_DIR}/{name}"), SUBJECT, year, number, f"第 {number} 题"
                )
                or ""
            )
            copied_by_name[name] = copied
            if copied and copied not in images:
                images.append(copied)
        return f"![图]({ASSET_URL_PREFIX}{copied})" if copied else match.group(0)

    rewritten = _IMAGE.sub(replace, stem)
    return rewritten.strip(), tuple(images)
