"""英语二：LIziak112__structured-kaoyan-english 的 data/<年>-2/<年>-2.json。

一个 group 就是一份材料（完形全文、阅读一篇、Part B、翻译原文），题目在它下面；
Part B 的 A–G 选项在组上，复制进每道题，答案才是不重复的下标。
完形、Part B、翻译的题干是空的，正文在 `material` 里。
"""

import re
from collections.abc import Iterator
from dataclasses import replace
from typing import Any

from asktolearn.bank.importers.base import ImportContext
from asktolearn.bank.models import (
    ImportedPaper,
    ImportedQuestion,
    ImportedSection,
    as_float,
    as_int,
    as_list,
    as_object,
    as_str,
    parse_choice_letters,
    unique,
)

SOURCE_DIR = "LIziak112__structured-kaoyan-english"
SUBJECT = "english2"
DURATION_MIN = 180

_DIR = re.compile(r"^(\d{4})-2$")
_KIND_BY_TYPE = {
    "cloze": "cloze",
    "reading": "reading",
    "heading_matching": "part_b",
    "matching": "part_b",
    "translation_full": "translation",
    "writing": "writing",
}
TOPICS = {
    "cloze": "完形填空",
    "reading": "阅读理解",
    "part_b": "新题型",
    "translation": "翻译",
    "writing_a": "小作文",
    "writing_b": "大作文",
}
_MATERIAL_KINDS = frozenset({"cloze", "reading", "part_b", "translation"})


def load(ctx: ImportContext, since: int) -> Iterator[ImportedPaper]:
    directory = ctx.path(SOURCE_DIR) / "data"
    if not directory.is_dir():
        ctx.warn(SUBJECT, None, f"{SOURCE_DIR}/data", "目录不存在，跳过英语二")
        return
    for path in sorted(directory.glob("*-2/*-2.json")):
        match = _DIR.match(path.parent.name)
        if match is None:
            continue
        year = int(match.group(1))
        if year < since:
            continue
        paper = _paper(ctx, path.parent.name, year)
        if paper is not None:
            yield paper


def _paper(ctx: ImportContext, folder: str, year: int) -> ImportedPaper | None:
    relative = f"{SOURCE_DIR}/data/{folder}/{folder}.json"
    raw = ctx.read_json(SUBJECT, relative)
    if raw is None:
        return None
    payload = as_object(raw)
    raw_sections = as_list(payload.get("sections"))
    if not raw_sections:
        ctx.warn(SUBJECT, year, relative, "没有 sections，跳过这一卷")
        return None
    failed = 0
    sections: list[ImportedSection] = []
    for section_value in raw_sections:
        section = as_object(section_value)
        groups = as_list(section.get("groups"))
        built: list[ImportedSection] = []
        for group_value in groups:
            group = as_object(group_value)
            try:
                piece = _section(ctx, folder, year, section, group)
            except (KeyError, TypeError, ValueError) as error:
                failed += 1
                ctx.warn(
                    SUBJECT,
                    year,
                    f"{as_str(section.get('title'))} 的一个分组",
                    f"解析失败：{error}",
                )
                continue
            if piece is not None and piece.questions:
                built.append(piece)
        sections.extend(_with_scores(built, section.get("score")))
    if not sections:
        ctx.warn(SUBJECT, year, relative, "这一卷一道题都没解析出来")
        return None
    return ImportedPaper(
        subject=SUBJECT,
        year=year,
        title=f"{year} 年全国硕士研究生招生考试英语（二）试题",
        score_total=sum(section.score or 0 for section in sections),
        duration_min=DURATION_MIN,
        source=relative,
        sections=tuple(sections),
        failed=failed,
    )


def _with_scores(sections: list[ImportedSection], declared: object) -> list[ImportedSection]:
    """小题没带分值时，把来源给的大题总分（如阅读 Part A 40 分）平摊到这一大题的每道题。

    2025 的题目没有 score 字段；不按大题摊开的话，Part A 的每个阅读组都会各算 40 分。
    """
    questions = [question for section in sections for question in section.questions]
    known = sum(question.score or 0 for question in questions if question.score is not None)
    missing = sum(1 for question in questions if question.score is None)
    each: float | None = None
    if missing and isinstance(declared, (int, float)):
        each = max(0.0, float(declared) - known) / missing
    scored: list[ImportedSection] = []
    for section in sections:
        items = tuple(
            replace(question, score=each)
            if question.score is None and each is not None
            else question
            for question in section.questions
        )
        total = sum(question.score or 0 for question in items)
        scored.append(replace(section, questions=items, score=total or None))
    return scored


def _kind_of(group: dict[str, Any], section: dict[str, Any]) -> str:
    raw = as_str(group.get("type"))
    if raw in _KIND_BY_TYPE:
        return _KIND_BY_TYPE[raw]
    # 2023 的阅读组没有 type，只能从标题和题号判断。
    if as_str(group.get("title")).upper().startswith("TEXT"):
        return "reading"
    section_title = as_str(section.get("title"))
    for marker, kind in (
        ("Part B", "part_b"),
        ("Translation", "translation"),
        ("Writing", "writing"),
        ("Use of English", "cloze"),
    ):
        if marker in section_title:
            return kind
    numbers = [
        number
        for number in (
            as_int(as_object(value).get("number")) for value in as_list(group.get("questions"))
        )
        if number is not None
    ]
    first = min(numbers) if numbers else 0
    if first <= 20:
        return "cloze"
    if first <= 40:
        return "reading"
    return "part_b" if first <= 45 else "translation"


def _section(
    ctx: ImportContext,
    folder: str,
    year: int,
    section: dict[str, Any],
    group: dict[str, Any],
) -> ImportedSection | None:
    kind = _kind_of(group, section)
    material = None
    if kind in _MATERIAL_KINDS:
        parts = [as_str(part).strip() for part in as_list(group.get("passage"))]
        material = "\n\n".join(part for part in parts if part) or None
    group_options = as_object(group.get("options"))
    shared_options = tuple(as_str(group_options[key]) for key in sorted(group_options))
    group_images = _image_names(group.get("images"))
    questions: list[ImportedQuestion] = []
    for value in as_list(group.get("questions")):
        item = as_object(value)
        number = as_int(item.get("number"))
        if number is None:
            continue
        question_kind = kind
        if kind == "writing":
            question_kind = "writing_a" if number <= 47 else "writing_b"
        questions.append(
            _question(ctx, folder, year, item, question_kind, shared_options, group_images)
        )
    if not questions:
        return None
    # 小作文和大作文是分开的两大题，题号决定是哪一种。
    section_kind = questions[0].kind if kind == "writing" else kind
    title = as_str(
        group.get("title") or section.get("title") or TOPICS.get(section_kind, section_kind)
    )
    return ImportedSection(
        title=title,
        kind=section_kind,
        score=sum(question.score or 0 for question in questions) or None,
        material=material,
        instructions=as_str(section.get("instructions")).strip() or None,
        questions=tuple(questions),
    )


def _question(
    ctx: ImportContext,
    folder: str,
    year: int,
    item: dict[str, Any],
    kind: str,
    shared_options: tuple[str, ...],
    group_images: list[str],
) -> ImportedQuestion:
    number = as_int(item.get("number")) or 0
    raw_options = as_object(item.get("options"))
    options = (
        tuple(as_str(raw_options[key]) for key in sorted(raw_options))
        if raw_options
        else shared_options
    )
    images: list[str] = []
    for name in [
        *group_images,
        *_image_names(item.get("images")),
        *_image_names(item.get("image")),
    ]:
        copied = ctx.copy_asset(
            ctx.path(f"{SOURCE_DIR}/data/{folder}/{name}"),
            SUBJECT,
            year,
            number,
            f"第 {number} 题",
        )
        if copied is not None and copied not in images:
            images.append(copied)
    raw_answer = as_str(item.get("answer")).strip()
    if kind in ("cloze", "reading", "part_b"):
        indices = parse_choice_letters(raw_answer, len(options)) if raw_answer else []
        answer: dict[str, Any] = {"choices": indices} if indices else {}
    elif raw_answer:
        answer = {"text": raw_answer}
    else:
        answer = {}
    # 完形和 Part B 的小题本身没有题干（正文在材料里）；补一句占位，
    # 列表、搜索和朗读才不会拿到空字符串。
    stem = as_str(item.get("stem")).strip()
    if not stem:
        if kind == "cloze":
            stem = f"第 {number} 空（见材料）"
        elif kind == "part_b":
            stem = f"第 {number} 题（见材料）"
        elif kind == "translation":
            stem = "把材料里的段落译成中文"
        else:
            stem = f"第 {number} 题（见材料）"
    topic = TOPICS.get(kind, kind)
    return ImportedQuestion(
        number=number,
        kind=kind,
        stem=stem,
        options=options,
        answer=answer,
        score=as_float(item.get("score")),
        explanation=as_str(item.get("explanation")).strip() or None,
        images=tuple(images),
        tags=unique([topic, "英语二"]),
        topic=topic,
        source=f"{SOURCE_DIR}/data/{folder}/{folder}.json#{number}",
        verify="single_source" if answer else "missing_answer",
    )


def _image_names(source: object) -> list[str]:
    if isinstance(source, str):
        return [source] if source else []
    return [name for name in map(as_str, as_list(source)) if name]
