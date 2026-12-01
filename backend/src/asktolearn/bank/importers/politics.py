"""政治：Nishino0525Nanase__kaoyan-politics 的 dist/questions.json。

每年 16 单选 + 17 多选 + 5 分析题。分析题的参考答案是复习提纲，存成 answer.text；
`explanation` 只是来源方写的一句话提示，不当答案用。
"""

from collections.abc import Iterator
from typing import Any

from asktolearn.bank.importers.base import ImportContext
from asktolearn.bank.models import (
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

SOURCE = "Nishino0525Nanase__kaoyan-politics/dist/questions.json"
SUBJECT = "politics"
DURATION_MIN = 180

# 题型、大题标题、每题分值。
SECTIONS: tuple[tuple[str, str, float], ...] = (
    ("single", "一、单项选择题", 1.0),
    ("multiple", "二、多项选择题", 2.0),
    ("analysis", "三、材料分析题", 10.0),
)
SCORES = {kind: score for kind, _, score in SECTIONS}


def load(ctx: ImportContext, since: int) -> Iterator[ImportedPaper]:
    raw_payload = ctx.read_json(SUBJECT, SOURCE)
    if raw_payload is None:
        return
    raw = as_list(as_object(raw_payload).get("questions"))
    if not raw:
        ctx.warn(SUBJECT, None, SOURCE, "没有 questions 列表，跳过政治")
        return
    by_year: dict[int, list[dict[str, Any]]] = {}
    for value in raw:
        item = as_object(value)
        year = as_int(item.get("year"))
        if year is not None and year >= since:
            by_year.setdefault(year, []).append(item)
    for year in sorted(by_year):
        yield _paper(ctx, year, by_year[year])


def _paper(ctx: ImportContext, year: int, items: list[dict[str, Any]]) -> ImportedPaper:
    failed = 0
    sections: list[ImportedSection] = []
    for kind, title, default_score in SECTIONS:
        questions: list[ImportedQuestion] = []
        for item in sorted(items, key=_number):
            if as_str(item.get("type")) != kind:
                continue
            try:
                questions.append(_question(item))
            except (KeyError, TypeError, ValueError) as error:
                failed += 1
                ctx.warn(SUBJECT, year, f"第 {item.get('number')} 题", f"解析失败：{error}")
        if not questions:
            continue
        sections.append(
            ImportedSection(
                title=title,
                kind=kind,
                score=default_score * len(questions),
                questions=tuple(questions),
            )
        )
    return ImportedPaper(
        subject=SUBJECT,
        year=year,
        title=f"{year} 年全国硕士研究生招生考试思想政治理论试题",
        score_total=sum(section.score or 0 for section in sections),
        duration_min=DURATION_MIN,
        source=SOURCE,
        sections=tuple(sections),
        failed=failed,
    )


def _number(item: dict[str, Any]) -> int:
    return as_int(item.get("number")) or 0


def _question(item: dict[str, Any]) -> ImportedQuestion:
    kind = as_str(item.get("type"))
    if kind not in SCORES:
        raise ValueError(f"不认识的题型 {kind!r}")
    number = as_int(item.get("number"))
    if number is None:
        raise ValueError("没有题号")
    stem = as_str(item.get("stem")).strip()
    if not stem:
        raise ValueError("题干是空的")
    raw_options = as_object(item.get("options"))
    options = tuple(as_str(raw_options[key]) for key in sorted(raw_options))
    if kind == "analysis":
        text = as_str(item.get("referenceAnswer") or item.get("explanation")).strip()
        answer: dict[str, Any] = {"text": text} if text else {}
    else:
        raw = item.get("answer")
        letters = "".join(map(as_str, as_list(raw))) or as_str(raw)
        indices = parse_choice_letters(letters, len(options)) if letters.strip() else []
        answer = {"choices": indices} if indices else {}
    if not answer:
        verify = "missing_answer"
    elif item.get("verified") is False:
        verify = "single_source"
    else:
        verify = "ok"
    point = as_str(item.get("knowledgePoint") or item.get("topic")).strip()
    domain = as_str(item.get("subject")).strip()
    tags = [as_str(tag) for tag in as_list(item.get("tags"))]
    return ImportedQuestion(
        number=number,
        kind=kind,
        stem=stem,
        options=options,
        answer=answer,
        score=SCORES[kind],
        explanation=as_str(item.get("explanation")).strip() or None,
        tags=unique([point, domain, *tags, "政治"]),
        topic=point or domain or "政治",
        source=f"{SOURCE}#{as_str(item.get('id'))}",
        verify=verify,
    )
