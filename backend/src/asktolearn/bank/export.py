"""把一份模拟考试导出成 Word 文档。

公式不转成图片，按 LaTeX 原文（`$...$`）放进文字里；图片从题库素材目录读出来嵌入。
中文字体不写死，用 python-docx 的默认样式，Word 打开时按系统字体回退。
"""

import io
import re
from collections.abc import Callable, Sequence
from pathlib import Path

from docx import Document
from docx.document import Document as DocumentType
from docx.shared import Inches

from asktolearn.bank.exam_store import ExamQuestion, ExamRow, QuestionKey
from asktolearn.bank.models import SectionRow, answer_choices

_IMAGE = re.compile(r"!\[[^\]]*\]\([^)]*\)")
_CLOZE_BLANK = re.compile(r"\{\{\s*\d+\s*\}\}")
_LETTERS = "ABCDEFGH"


def build_exam_docx(
    *,
    exam: ExamRow,
    questions: Sequence[ExamQuestion],
    sections: dict[str, SectionRow],
    keys: dict[str, QuestionKey] | None = None,
    resolve_asset: Callable[[str], Path | None],
    with_answers: bool,
) -> bytes:
    document = Document()
    document.add_heading(exam.title, level=0)
    document.add_paragraph(
        f"科目：{exam.subject}　时长：{exam.duration_min} 分钟　总分：{exam.total_score:g} 分"
    )
    document.add_paragraph("答案与解析：交卷后才附" if not with_answers else "含答案与解析")

    for section_id, group in _by_section(questions):
        section = sections.get(section_id)
        if section is not None and section.title:
            document.add_heading(section.title, level=1)
        if section is not None and section.material:
            for line in _paragraphs(section.material):
                document.add_paragraph(line)
        for question in group:
            document.add_paragraph(
                f"{question.number}. {_plain(question.stem)}（{question.score:g} 分）"
            )
            for index, option in enumerate(question.options):
                letter = _LETTERS[index] if index < len(_LETTERS) else str(index + 1)
                document.add_paragraph(f"{letter}. {_plain(option)}")
            _add_images(document, question.images, resolve_asset)

    document.add_page_break()
    document.add_heading("答题卡", level=1)
    _answer_sheet(document, questions)

    if with_answers and keys is not None:
        document.add_page_break()
        document.add_heading("答案与解析（参考答案）", level=1)
        for question in questions:
            key = keys.get(question.id)
            if key is None:
                continue
            document.add_paragraph(f"{question.number}. {_answer_text(key)}")
            for text in (key.explanation, key.solution):
                if text and text.strip():
                    document.add_paragraph(_plain(text.strip()))

    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def _by_section(
    questions: Sequence[ExamQuestion],
) -> list[tuple[str, list[ExamQuestion]]]:
    """按卷面顺序把题分组：同一份材料的小题排在一起。"""
    groups: dict[str, list[ExamQuestion]] = {}
    order: list[str] = []
    for question in sorted(questions, key=lambda item: item.number):
        if question.section_id not in groups:
            order.append(question.section_id)
        groups.setdefault(question.section_id, []).append(question)
    return [(section_id, groups[section_id]) for section_id in order]


def _plain(text: str) -> str:
    """题干里的 Markdown 图片换成图（单独嵌入），完形正文的空位换成下划线。"""
    return _CLOZE_BLANK.sub("______", _IMAGE.sub("", text)).strip()


def _paragraphs(text: str) -> list[str]:
    return [line for line in (_plain(part) for part in text.split("\n")) if line]


def _add_images(
    document: DocumentType, images: Sequence[str], resolve_asset: Callable[[str], Path | None]
) -> None:
    for name in images:
        target = resolve_asset(name)
        if target is None:
            continue
        try:
            document.add_picture(str(target), width=Inches(4.2))
        except Exception:  # 一张坏图不该让整份试卷导不出来
            continue


def _answer_sheet(document: DocumentType, questions: Sequence[ExamQuestion]) -> None:
    table = document.add_table(rows=1, cols=2)
    table.style = "Table Grid"
    header = table.rows[0].cells
    header[0].text = "题号"
    header[1].text = "作答"
    for question in questions:
        cells = table.add_row().cells
        cells[0].text = str(question.number)
        cells[1].text = ""


def _answer_text(key: QuestionKey) -> str:
    choices = answer_choices(key.answer)
    if choices:
        letters = "".join(
            _LETTERS[index] if index < len(_LETTERS) else str(index + 1) for index in choices
        )
        return f"答案：{letters}"
    text = key.answer.get("text")
    return f"参考答案：{_plain(text) if isinstance(text, str) and text.strip() else '（缺）'}"
