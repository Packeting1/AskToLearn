"""把题库里的数据写成给模型读的紧凑文字：统计摘要、真题全文、选择题的作答结果。

数字和答案都只来自库里；每一段都有长度上限，免得一次工具调用挤掉对话本身。
"""

from collections.abc import Sequence

from asktolearn.bank.models import (
    SUBJECTS,
    BankStats,
    Question,
    SectionRow,
    answer_choices,
    is_choice,
)

STATS_MAX_CHARS = 1500
SEARCH_MAX_CHARS = 4000
QUESTION_MAX_CHARS = 600
MAX_GROUPS = 15
# 样本少于这个数的卷子时，只能描述，下不了规律的结论。
MIN_COMPARABLE_PAPERS = 2

BY_LABELS = {"year": "年份", "kind": "题型", "tag": "考点标签", "answer": "答案字母"}
NO_BANK = "题库还没导入，用不了真题；改用自编题。"


def clip(text: str, limit: int) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1] + "…"


def label(index: int) -> str:
    return chr(ord("A") + index)


def letters(indices: Sequence[int]) -> str:
    return "".join(label(index) for index in sorted(indices))


def subject_name(question: Question) -> str:
    return SUBJECTS.get(question.subject, question.subject)


def title(question: Question) -> str:
    return f"{question.year} {subject_name(question)} 第 {question.number} 题"


def _verify_note(question: Question) -> str:
    return {
        "ok": "两个来源一致",
        "single_source": "单一来源",
        "manual": "人工校对过",
        "missing_answer": "没有参考答案",
    }.get(question.verify, question.verify)


def question_text(question: Question, *, stem: int, note: int) -> str:
    """一道真题：题干、选项、参考答案、解析、来源。"""
    score = f"{question.score:g} 分 · " if question.score is not None else ""
    lines = [
        f"[{question.id}] {title(question)} · {question.kind} · {score}"
        f"考点：{question.topic or '无'}",
        f"题干：{clip(question.stem, stem)}",
    ]
    if question.options:
        lines.append(
            "选项："
            + "；".join(f"{label(i)}. {clip(o, 40)}" for i, o in enumerate(question.options))
        )
    if is_choice(question.kind):
        correct = answer_choices(question.answer)
        lines.append(
            f"参考答案：{letters(correct) if correct else '缺'}（{_verify_note(question)}）"
        )
    else:
        reference = question.answer.get("text")
        lines.append(
            f"参考答案：{clip(reference, note) if isinstance(reference, str) else '缺'}"
            f"（{_verify_note(question)}）"
        )
    explanation = question.explanation or question.solution
    if explanation:
        lines.append(f"解析：{clip(explanation, note)}")
    if question.source:
        lines.append(f"来源：{clip(question.source, 60)}")
    return "\n".join(lines)


def search_text(questions: Sequence[Question], total: int) -> str:
    if not questions:
        return (
            "题库里没有符合条件的真题。放宽条件再试一次，"
            "或者改用 ask_question 自编一道（题干末尾标「自编」）。"
        )
    header = f"共 {total} 道符合，列出 {len(questions)} 道（答案都是参考答案，不是官方发布）："
    body = [clip_block(question_text(q, stem=260, note=150), QUESTION_MAX_CHARS) for q in questions]
    return clip_block("\n\n".join([header, *body]), SEARCH_MAX_CHARS)


def semantic_search_text(hits: Sequence[tuple[Question, float]], total: int) -> str:
    """语义检索的结果：可能按意思命中，所以标出相关度，让模型自己核对题号。"""
    if not hits:
        return (
            "题库里没有找到接近的真题。换个说法再搜一次，"
            "或者改用 ask_question 自编一道（题干末尾标「自编」）。"
        )
    header = (
        f"共 {total} 道接近的真题，按相关度列出 {len(hits)} 道。"
        "相关度是相对的排序分（1.00 最高），不是命中率；题号要对上再讲"
        "（答案都是参考答案，不是官方发布）："
    )
    body = [
        f"相关度 {score:.2f}\n"
        + clip_block(question_text(q, stem=260, note=150), QUESTION_MAX_CHARS)
        for q, score in hits
    ]
    return clip_block("\n\n".join([header, *body]), SEARCH_MAX_CHARS)


def weak_text(questions: Sequence[Question], topics: Sequence[str], fallback: bool) -> str:
    """挑给学生的薄弱题：说明按哪些考点挑的，题号和科目年份要写清楚。"""
    if not questions:
        return (
            "题库里暂时没有能出的选择题（要带参考答案和选项）。"
            "改用 ask_question 自编一道（题干末尾标「自编」）。"
        )
    scope = (
        "还没有足够的做题记录，这些是按考点随机挑的"
        if fallback
        else "按学生的薄弱和到期考点挑的，考点：" + "、".join(topics)
    )
    header = (
        f"{scope}。共 {len(questions)} 道，都是带参考答案的选择题；"
        "挑一道用 ask_bank_question 出给他（答案都是参考答案，不是官方发布）："
    )
    body = [clip_block(question_text(q, stem=200, note=120), QUESTION_MAX_CHARS) for q in questions]
    return clip_block("\n\n".join([header, *body]), SEARCH_MAX_CHARS)


def clip_block(text: str, limit: int) -> str:
    """保留换行的截断，用在已经分好行的块上。"""
    return text if len(text) <= limit else text[: limit - 1] + "…"


def history_text(question: Question, section: SectionRow | None, verdict: str) -> str:
    """作答之后给模型看的完整一题：模型要据此讲题，所以题干、材料、解析都带上。"""
    parts = [f"题库真题：{title(question)}（考点：{question.topic or '无'}）。{verdict}"]
    if section is not None and section.material:
        parts.append(f"材料：{clip(section.material, 1000)}")
    parts.append(question_text(question, stem=1500, note=800))
    return "\n".join(parts)


def stats_text(
    stats: BankStats,
    *,
    subject: str,
    by: str,
    topic: str | None,
    since: int | None,
    until: int | None,
) -> str:
    name = SUBJECTS.get(subject, subject)
    scope = "".join(
        [
            f"，考点 {topic}" if topic else "",
            f"，{since} 年起" if since else "",
            f"，{until} 年止" if until else "",
        ]
    )
    sample = stats.sample
    if sample.questions == 0:
        return (
            f"题库里没有符合条件的{name}真题（{scope.lstrip('，') or '不限条件'}）。"
            "不要编造统计数字。"
        )
    years = next((c.years for c in stats.coverage if c.subject == subject), ())
    lines = [
        f"{name}真题统计（按{BY_LABELS[by]}{scope}）："
        f"样本 {sample.papers} 份试卷、{sample.questions} 题。",
        "题库里有卷的年份：" + ("、".join(map(str, years)) or "无") + "。",
        f"合计 {stats.total.questions} 题、{stats.total.score:g} 分"
        f"（选择题 {stats.total.choice}、文本题 {stats.total.text}）。",
    ]
    groups = [g for g in stats.groups if not (by == "answer" and g.key == "文本")]
    for group in groups[:MAX_GROUPS]:
        lines.append(f"- {group.key}：{group.questions} 题、{group.score:g} 分")
    if len(groups) > MAX_GROUPS:
        lines.append(f"（另有 {len(groups) - MAX_GROUPS} 组省略）")
    if by == "answer":
        lines.append("答案分布只是对历年参考答案的描述，不能用来猜答案。")
    if sample.papers < MIN_COMPARABLE_PAPERS:
        lines.append(f"样本只有 {sample.papers} 份试卷，只能描述，不要据此下规律结论。")
    return clip_block("\n".join(lines), STATS_MAX_CHARS)
