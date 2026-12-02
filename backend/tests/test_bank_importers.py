"""四种真题来源的解析（用同结构的临时 fixture）和导入幂等、素材复制。"""

import json
from pathlib import Path
from typing import Any

from asktolearn.bank.importers import IMPORTERS, ImportContext, math2
from asktolearn.bank.models import ImportedPaper


def _write(root: Path, relative: str, content: str) -> None:
    path = root / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")


def _load(
    subject: str, root: Path, assets: Path, since: int = 2016
) -> tuple[list[ImportedPaper], ImportContext]:
    context = ImportContext(root, assets)
    return list(IMPORTERS[subject](context, since)), context


POLITICS = {
    "metadata": {"title": "fixture"},
    "questions": [
        {
            "id": "2016-01",
            "year": 2016,
            "number": 1,
            "type": "single",
            "subject": "马原",
            "topic": "物质与运动",
            "knowledgePoint": "运动与静止",
            "tags": ["运动与静止", "马原"],
            "stem": "动和静的关系是",
            "options": {"A": "静中有动", "B": "动中有静", "C": "只有动", "D": "只有静"},
            "answer": ["A"],
            "explanation": "一句话提示",
            "verified": True,
        },
        {
            "id": "2016-34",
            "year": 2016,
            "number": 34,
            "type": "analysis",
            "subject": "马原",
            "topic": "认识与真理",
            "knowledgePoint": "认识与实践",
            "tags": ["认识与实践"],
            "stem": "材料分析题",
            "options": None,
            "answer": None,
            "explanation": None,
            "referenceAnswer": None,
            "verified": False,
        },
        {
            "id": "2019-01",
            "year": 2019,
            "number": 1,
            "type": "single",
            "subject": "思法",
            "topic": "道德",
            "knowledgePoint": "道德的功能",
            "tags": ["道德的功能"],
            "stem": "道德的功能是",
            "options": {"A": "甲", "B": "乙", "C": "丙", "D": "丁"},
            "answer": ["C"],
            "explanation": None,
            "verified": False,
        },
        {
            "id": "2015-01",
            "year": 2015,
            "number": 1,
            "type": "single",
            "subject": "马原",
            "knowledgePoint": "旧题",
            "tags": [],
            "stem": "2015 年的题",
            "options": {"A": "甲"},
            "answer": ["A"],
            "verified": True,
        },
    ],
}

MATH_JS = """
/* fixture：只取数学二 */
PAPERS['2016-1'] = [
  Q(1, '高数', '数学一的题', '常规', 1, R`数学一`, null, R`1`, R`解析`)
];
PAPERS['2016-2'] = [
  Q(1, '高数', '无穷小阶的比较', '常规', 1,
    R`设 $x\\to0$，则（　　）．<br><fig>figs/2016/m2-q4.png</fig>`,
    [R`$a$`, R`$b$`, R`$c$`, R`$d$`], 'C', R`先比较 $x^{1/2}$，故 C．`),
  Q(2, '线代', '矩阵相似', '常规', 2, R`矩阵题`, [R`$1$`, R`$2$`], 'B', R`解析`),
  Q(3, '高数', '坏掉的一道题', '常规', 1, R`缺逗号` R`x`),
  Q(9, '高数', '极限', '常规', 2, R`填空 $\\lim_{x\\to0}\\frac{\\sin x}{x}=$ ______．`,
    null, R`$1$`, R`重要极限`),
  Q(15, '高数', '证明', '中档', 3, R`证明题`, null, R`见解析`, R`解析`)
];
"""

ENGLISH = {
    "year": 2016,
    "exam": "英语二",
    "sections": [
        {
            "title": "Section I Use of English",
            "instructions": "Choose the best word.",
            "score": 10,
            "groups": [
                {
                    "type": "cloze",
                    "passage": ["Text with {{1}} and {{2}}."],
                    "questions": [
                        {
                            "number": 1,
                            "score": 0.5,
                            "options": {"A": "a", "B": "b", "C": "c", "D": "d"},
                            "answer": "B",
                            "explanation": "解析",
                        },
                        {
                            "number": 2,
                            "score": 0.5,
                            "options": {"A": "a", "B": "b", "C": "c", "D": "d"},
                            "answer": "C",
                            "explanation": "解析",
                        },
                    ],
                }
            ],
        },
        {
            "title": "Section II Reading Comprehension — Part A",
            "score": 40,
            "groups": [
                {
                    "title": "Text 1",
                    "type": "reading",
                    "passage": ["Passage one."],
                    "questions": [
                        {
                            "number": 21,
                            "stem": "Q21",
                            "options": {"A": "a", "B": "b", "C": "c", "D": "d"},
                            "answer": "A",
                            "explanation": "e",
                        },
                        {
                            "number": 22,
                            "stem": "Q22",
                            "options": {"A": "a", "B": "b", "C": "c", "D": "d"},
                            "answer": "D",
                            "explanation": "e",
                        },
                    ],
                },
                {
                    # 2023 的阅读组没有 type，只能靠标题判断。
                    "title": "Text 2",
                    "passage": ["Passage two."],
                    "questions": [
                        {
                            "number": 26,
                            "stem": "Q26",
                            "options": {"A": "a", "B": "b", "C": "c", "D": "d"},
                            "answer": "B",
                            "explanation": "e",
                        },
                        {
                            "number": 27,
                            "stem": "Q27",
                            "options": {"A": "a", "B": "b", "C": "c", "D": "d"},
                            "answer": "C",
                            "explanation": "e",
                        },
                    ],
                },
            ],
        },
        {
            "title": "Section II Reading Comprehension — Part B",
            "score": 10,
            "groups": [
                {
                    "type": "heading_matching",
                    "passage": ["{{41}} first", "{{42}} second"],
                    "options": {
                        "A": "Be silly",
                        "B": "Have fun",
                        "C": "Ask for help",
                        "D": "Express your emotions",
                        "E": "Notice things",
                        "F": "Focus",
                        "G": "Rest",
                    },
                    "questions": [
                        {"number": 41, "answer": "D", "explanation": "e"},
                        {"number": 42, "answer": "A", "explanation": "e"},
                    ],
                }
            ],
        },
        {
            "title": "Section III Translation",
            "score": 15,
            "groups": [
                {
                    "type": "translation_full",
                    "passage": ["Translate this sentence."],
                    "questions": [
                        {"number": 46, "score": 15, "answer": "参考译文", "explanation": "e"}
                    ],
                }
            ],
        },
        {
            "title": "Section IV Writing — Part A",
            "score": 10,
            "groups": [
                {
                    "type": "writing",
                    "questions": [
                        {
                            "number": 47,
                            "score": 10,
                            "stem": "Write a letter.",
                            "answer": "范文 A",
                        }
                    ],
                }
            ],
        },
        {
            "title": "Section IV Writing — Part B",
            "score": 15,
            "groups": [
                {
                    "type": "writing",
                    "images": ["assets/2016-2-q48.jpg"],
                    "questions": [
                        {
                            "number": 48,
                            "score": 15,
                            "stem": "Write an essay.",
                            "answer": "范文 B",
                        }
                    ],
                }
            ],
        },
    ],
}

CHIYUNXIAN: list[dict[str, Any]] = [
    {
        "id": "2016-01",
        "year": 2016,
        "num": 1,
        "book": "ds",
        "chapter": "ds2",
        "point": "ds_link",
        "stem": "链表插入",
        "options": {"A": "甲", "B": "乙", "C": "丙", "D": "丁"},
        "answer": "B",
        "imgs": ["assets/bok/2016-01-1.png"],
    },
    {
        "id": "2016-02",
        "year": 2016,
        "num": 2,
        "book": "co",
        "chapter": "co5",
        "point": "co_exception",
        "stem": "异常与中断",
        "options": {"A": "甲", "B": "乙", "C": "丙", "D": "丁"},
        "answer": "A",
        "imgs": [],
    },
    {
        "id": "2016-03",
        "year": 2016,
        "num": 3,
        "book": "ds",
        "chapter": "ds2",
        "point": "ds_link",
        "stem": "四个选项画在题图里",
        "options": None,
        "answer": "C",
        "imgs": ["assets/bok/2016-03-1.png"],
    },
]

CHIYUNXIAN_META: dict[str, Any] = {
    "meta": {},
    "books": [
        {"id": "ds", "name": "数据结构", "chapters": [{"id": "ds2", "title": "线性表"}]},
        {"id": "co", "name": "计算机组成原理", "chapters": [{"id": "co5", "title": "中央处理器"}]},
    ],
    "points": [
        {"id": "ds_link", "title": "链表"},
        {"id": "co_exception", "title": "异常与中断"},
    ],
    "questions": [],
}

PAPER_MD = """
# 2016 年 408

## 一、单项选择题

### 第 1 题（2 分）

单选一（chiyunxian 才是主来源，这里不用）

## 二、综合应用题

第 41～47 题，共 70 分。

### 第 41 题（9 分）

题 41 题干，见下图。

![第 41 题图](imgs/2016-p09-fig01.png)

（1）第一问？

### 第 42 题（8 分）

题 42 题干，a &gt; b。
"""

ANSWERS: list[dict[str, Any]] = [
    {
        "id": "2016-01",
        "choices": [{"key": "A", "text": "甲"}],
        "correctAnswers": ["B"],
        "answerText": "答案：B",
    },
    {
        "id": "2016-02",
        "choices": [],
        "correctAnswers": ["C"],
        "answerText": "答案：C",
    },
    {
        "id": "2016-41",
        "choices": [],
        "correctAnswers": [],
        "answerText": "（1）第一问的答案。",
    },
]


def _politics_root(tmp_path: Path) -> Path:
    _write(
        tmp_path,
        "Nishino0525Nanase__kaoyan-politics/dist/questions.json",
        json.dumps(POLITICS, ensure_ascii=False),
    )
    return tmp_path


def _math_root(tmp_path: Path) -> Path:
    _write(tmp_path, "3456038583-gif__kaoyan-math-site/data2016.js", MATH_JS)
    _write(tmp_path, "3456038583-gif__kaoyan-math-site/figs/2016/m2-q4.png", "png")
    return tmp_path


def _english_root(tmp_path: Path) -> Path:
    folder = "LIziak112__structured-kaoyan-english/data/2016-2"
    _write(tmp_path, f"{folder}/2016-2.json", json.dumps(ENGLISH, ensure_ascii=False))
    _write(tmp_path, f"{folder}/assets/2016-2-q48.jpg", "jpg")
    return tmp_path


def _cs408_root(tmp_path: Path) -> Path:
    _write(
        tmp_path, "chiyunxian__408/data/questions.json", json.dumps(CHIYUNXIAN, ensure_ascii=False)
    )
    _write(
        tmp_path,
        "chiyunxian__408/data/questions.js",
        "window.__408_DATA__ = " + json.dumps(CHIYUNXIAN_META, ensure_ascii=False) + ";",
    )
    _write(tmp_path, "chiyunxian__408/assets/bok/2016-01-1.png", "png")
    _write(tmp_path, "chiyunxian__408/assets/bok/2016-03-1.png", "png")
    _write(tmp_path, "1deaaa__22408/历年408真题/2016-408真题.md", PAPER_MD)
    _write(tmp_path, "1deaaa__22408/历年408真题/imgs/2016-p09-fig01.png", "png")
    _write(
        tmp_path,
        "2157yy__408/public/question-details.json",
        json.dumps(ANSWERS, ensure_ascii=False),
    )
    return tmp_path


def test_politics_keeps_the_three_kinds_and_flags_unverified_answers(tmp_path: Path) -> None:
    papers, context = _load("politics", _politics_root(tmp_path), tmp_path / "assets")
    assert [paper.id for paper in papers] == ["politics-2016", "politics-2019"]
    paper = papers[0]
    assert [(section.kind, section.score) for section in paper.sections] == [
        ("single", 1.0),
        ("analysis", 10.0),
    ]
    single, analysis = paper.questions
    assert single.answer == {"choices": [0]}
    assert single.options == ("静中有动", "动中有静", "只有动", "只有静")
    assert (single.topic, single.verify) == ("运动与静止", "ok")
    assert single.tags == ("运动与静止", "马原", "政治")
    assert single.chapter is None
    assert analysis.answer == {}
    assert analysis.verify == "missing_answer"
    assert papers[1].questions[0].verify == "single_source"
    assert context.warnings == []


def test_math2_skips_one_broken_question_and_copies_figures(tmp_path: Path) -> None:
    assets = tmp_path / "assets"
    papers, context = _load("math2", _math_root(tmp_path), assets)
    assert len(papers) == 1
    paper = papers[0]
    assert paper.id == "math2-2016"
    assert paper.failed == 1
    assert [(section.kind, section.score) for section in paper.sections] == [
        ("choice", 8.0),
        ("fill", 4.0),
        ("solution", 10.0),
    ]
    first, second, fill, solution = paper.questions
    assert first.options == ("$a$", "$b$", "$c$", "$d$")
    assert first.answer == {"choices": [2]}
    assert "\n" in first.stem and "<br>" not in first.stem
    assert "![图](/bank/assets/math2/2016/m2-q4.png)" in first.stem
    assert first.images == ("math2/2016/m2-q4.png",)
    assert (assets / "math2/2016/m2-q4.png").read_text(encoding="utf-8") == "png"
    assert second.kind == "choice" and second.answer == {"choices": [1]}
    assert fill.kind == "fill" and fill.answer == {"text": "$1$"}
    assert solution.kind == "solution" and solution.solution == "解析"
    assert paper.score_total == 22.0
    assert any("第 3 题" in warning.where for warning in context.warnings)


def test_math2_scores_follow_the_paper_structure() -> None:
    assert [math2.kind_of(2016, number) for number in (1, 9, 15)] == [
        "choice",
        "fill",
        "solution",
    ]
    assert [math2.kind_of(2021, number) for number in (10, 11, 17)] == [
        "choice",
        "fill",
        "solution",
    ]
    assert math2.score_of(2016, 1) == 4.0
    assert math2.score_of(2016, 15) == 10.0
    assert math2.score_of(2016, 22) == 11.0
    assert math2.score_of(2021, 16) == 5.0
    assert math2.score_of(2021, 17) == 10.0
    assert math2.score_of(2021, 22) == 12.0


def test_english2_reads_groups_as_sections_and_spreads_scores(tmp_path: Path) -> None:
    assets = tmp_path / "assets"
    papers, context = _load("english2", _english_root(tmp_path), assets)
    assert context.warnings == []
    (paper,) = papers
    assert [(section.kind, section.score) for section in paper.sections] == [
        ("cloze", 1.0),
        ("reading", 20.0),
        ("reading", 20.0),
        ("part_b", 10.0),
        ("translation", 15.0),
        ("writing_a", 10.0),
        ("writing_b", 15.0),
    ]
    by_number = {question.number: question for question in paper.questions}
    assert by_number[1].stem == "第 1 空（见材料）" and by_number[1].kind == "cloze"
    assert by_number[1].answer == {"choices": [1]}
    assert by_number[26].kind == "reading"
    assert by_number[26].score == 10.0  # 来源没给小题分值，按 Part A 的 40 分平摊
    assert len(by_number[41].options) == 7
    assert by_number[41].answer == {"choices": [3]}
    assert by_number[41].stem == "第 41 题（见材料）"
    assert by_number[46].answer == {"text": "参考译文"}
    assert by_number[48].images == ("english2/2016/2016-2-q48.jpg",)
    assert (assets / "english2/2016/2016-2-q48.jpg").read_text(encoding="utf-8") == "jpg"
    assert paper.score_total == 91.0


def test_cs408_merges_single_choice_and_comprehensive(tmp_path: Path) -> None:
    assets = tmp_path / "assets"
    papers, context = _load("cs408", _cs408_root(tmp_path), assets)
    (paper,) = papers
    assert [(section.kind, section.score) for section in paper.sections] == [
        ("single", 6.0),
        ("comprehensive", 17.0),
    ]
    by_number = {question.number: question for question in paper.questions}
    assert by_number[1].verify == "ok"
    assert by_number[1].topic == "链表"
    assert by_number[1].tags == ("链表", "线性表", "数据结构", "计算机408")
    # 408 有章节：章来自源数据的 chapter，其它科目留空。
    assert by_number[1].chapter == "线性表"
    assert by_number[2].chapter == "中央处理器"
    assert by_number[41].chapter is None
    assert by_number[1].images == ("cs408/2016/2016-01-1.png",)
    # 选项画在题图里时补四个占位，答案下标仍按字母换算。
    assert by_number[3].options == (
        "A（选项见图）",
        "B（选项见图）",
        "C（选项见图）",
        "D（选项见图）",
    )
    assert by_number[3].answer == {"choices": [2]}
    assert by_number[2].verify == "single_source"
    assert any("不一致" in warning.message for warning in context.warnings)
    assert by_number[41].answer == {"text": "（1）第一问的答案。"}
    assert "![图](/bank/assets/cs408/2016/2016-p09-fig01.png)" in by_number[41].stem
    assert (assets / "cs408/2016/2016-p09-fig01.png").read_text(encoding="utf-8") == "png"
    assert "a > b" in by_number[42].stem  # HTML 实体还原
    assert by_number[42].answer == {}
    assert by_number[42].verify == "missing_answer"


def test_a_missing_source_only_warns(tmp_path: Path) -> None:
    papers, context = _load("politics", tmp_path, tmp_path / "assets")

    assert papers == []
    assert len(context.warnings) == 1
    assert "不存在" in context.warnings[0].message


def test_assets_outside_the_source_root_are_refused(tmp_path: Path) -> None:
    root = tmp_path / "qbank"
    root.mkdir()
    outside = tmp_path / "secret.png"
    outside.write_text("x", encoding="utf-8")
    context = ImportContext(root, tmp_path / "assets")

    assert context.copy_asset(outside, "math2", 2016, 1) is None
    assert any("超出" in warning.message for warning in context.warnings)


def test_assets_with_the_same_name_get_a_question_number_prefix(tmp_path: Path) -> None:
    root = tmp_path / "qbank"
    (root / "a").mkdir(parents=True)
    (root / "b").mkdir()
    first = root / "a" / "fig.png"
    second = root / "b" / "fig.png"
    first.write_text("1", encoding="utf-8")
    second.write_text("2", encoding="utf-8")
    context = ImportContext(root, tmp_path / "assets")

    assert context.copy_asset(first, "math2", 2016, 4) == "math2/2016/fig.png"
    assert context.copy_asset(second, "math2", 2016, 5) == "math2/2016/5-fig.png"
    # 同一张图只复制一次，换了题号也还是同一个文件。
    assert context.copy_asset(first, "math2", 2016, 6) == "math2/2016/fig.png"
