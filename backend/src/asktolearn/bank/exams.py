"""模拟考试组卷：整份真题卷（real）和按近年卷面结构从题库拼的仿真卷（simulated）。

仿真卷只抽题库里已有的题，绝不生成题目：抽不满就少给几题，并在蓝图里写明缺了哪些题型。
年份分散和考点权重都只依赖题库里的真实分布，随机种子由科目和最近年份固定，所以同一份
题库重复组卷的结果一致（前端重试创建不会忽多忽少）。
"""

import random
from collections import Counter
from dataclasses import dataclass
from typing import Any

from asktolearn.bank.models import SUBJECTS

# 四科都是 180 分钟，和统考一致；改科目时长只改这里。
EXAM_MINUTES: dict[str, int] = {"politics": 180, "math2": 180, "english2": 180, "cs408": 180}
# 考点权重看最近十年的卷子：更早的卷面结构和现在差得多。
HISTORY_YEARS = 10
# 题目的 topic 偶尔是空的（导入源没有知识点），按这个归类，别让它们从权重里消失。
UNKNOWN_TOPIC = "未分类"


@dataclass(frozen=True)
class PoolQuestion:
    """组卷用的题池行：只带选题需要的字段。"""

    id: str
    paper_id: str
    section_id: str
    year: int
    number: int
    kind: str
    score: float | None
    topic: str
    has_material: bool
    has_answer: bool


@dataclass(frozen=True)
class Unit:
    """抽题单位：普通题自己一个单位；带材料的题（完形、阅读、Part B）整块取。

    完形和阅读的小题离开材料就没法做，所以不能把一组里的小题拆开抽。
    """

    questions: tuple[PoolQuestion, ...]
    score: float
    topic: str

    @property
    def ids(self) -> tuple[str, ...]:
        return tuple(question.id for question in self.questions)

    @property
    def key(self) -> str:
        return self.questions[0].id

    @property
    def kind(self) -> str:
        return self.questions[0].kind

    @property
    def year(self) -> int:
        return self.questions[0].year


@dataclass(frozen=True)
class ExamItem:
    question_id: str
    number: int
    score: float
    kind: str
    topic: str
    paper_id: str
    section_id: str
    year: int


@dataclass(frozen=True)
class Assembled:
    items: tuple[ExamItem, ...]
    total_score: float
    blueprint: dict[str, Any]


def assemble_real(
    pool: list[PoolQuestion],
    *,
    paper_id: str,
    score_total: float | None = None,
) -> Assembled:
    """整份真题卷：题号和分值照搬卷面。"""
    items = tuple(
        ExamItem(
            question_id=question.id,
            number=question.number,
            score=_score(question),
            kind=question.kind,
            topic=question.topic,
            paper_id=question.paper_id,
            section_id=question.section_id,
            year=question.year,
        )
        for question in sorted(pool, key=lambda question: question.number)
    )
    total = score_total if score_total and score_total > 0 else sum(item.score for item in items)
    blueprint = _blueprint("real", items, paper_ids=[paper_id])
    return Assembled(items, total, blueprint)


def assemble_simulated(
    pool: list[PoolQuestion],
    *,
    subject: str,
    seed: str | None = None,
) -> Assembled | None:
    """按最近一年的题型题数、分值从题库拼一份仿真卷；拼不出来返回 None。"""
    usable = [question for question in pool if question.has_answer]
    if not usable:
        return None
    latest = max(question.year for question in usable)
    units = _units(usable)
    latest_units = [unit for unit in units if unit.year == latest]
    if not latest_units:
        return None
    weights = _topic_weights(usable, since=latest - HISTORY_YEARS + 1)
    rng = random.Random(seed if seed is not None else f"{subject}:{latest}")
    # 随机键一次算好：每次比较都取随机数的话，排序结果不可复现。
    keys = {unit.key: rng.random() for unit in units}
    by_kind: dict[str, list[Unit]] = {}
    for unit in units:
        by_kind.setdefault(unit.kind, []).append(unit)

    items: list[ExamItem] = []
    used_ids: set[str] = set()
    used_years: Counter[int] = Counter()
    number = 0
    for kind in dict.fromkeys(unit.kind for unit in latest_units):
        slots = [unit for unit in latest_units if unit.kind == kind]
        targets = _topic_targets(len(slots), weights, rng)
        for slot, target in zip(slots, targets, strict=True):
            picked = _pick(
                by_kind.get(kind, []),
                topic=target,
                count=len(slot.questions),
                used_ids=used_ids,
                used_years=used_years,
                keys=keys,
            )
            if picked is None:
                # 题库里确实没有可用的同类题：宁可少一题，也不自己编。
                continue
            used_ids.update(picked.ids)
            used_years[picked.year] += 1
            for question, score in zip(
                picked.questions, _split_score(slot.score, picked.questions), strict=True
            ):
                number += 1
                items.append(
                    ExamItem(
                        question_id=question.id,
                        number=number,
                        score=score,
                        kind=question.kind,
                        topic=question.topic,
                        paper_id=question.paper_id,
                        section_id=question.section_id,
                        year=question.year,
                    )
                )
    if not items:
        return None
    blueprint = _blueprint("simulated", tuple(items), source_year=latest, subject=subject)
    return Assembled(tuple(items), sum(item.score for item in items), blueprint)


def _score(question: PoolQuestion) -> float:
    return question.score if question.score and question.score > 0 else 0.0


def _units(pool: list[PoolQuestion]) -> list[Unit]:
    grouped: dict[str, list[PoolQuestion]] = {}
    units: list[Unit] = []
    for question in sorted(pool, key=lambda item: (item.year, item.number, item.id)):
        if question.has_material:
            grouped.setdefault(question.section_id, []).append(question)
        else:
            units.append(Unit((question,), _score(question), question.topic))
    for questions in grouped.values():
        units.append(
            Unit(
                tuple(questions),
                sum(_score(question) for question in questions),
                questions[0].topic,
            )
        )
    units.sort(key=lambda unit: (unit.year, unit.questions[0].number, unit.key))
    return units


def _topic_weights(pool: list[PoolQuestion], *, since: int) -> dict[str, int]:
    """最近十年每个考点出过多少题；某一科全在更早的年份时退回全部年份。"""
    recent = Counter(question.topic for question in pool if question.year >= since)
    if recent:
        return dict(recent)
    return dict(Counter(question.topic for question in pool))


def _topic_targets(count: int, weights: dict[str, int], rng: random.Random) -> list[str]:
    """把 `count` 个槽位按考点频率分成若干份（最大余数法），再打乱顺序。"""
    if not weights:
        return [UNKNOWN_TOPIC] * count
    total = sum(weights.values())
    raw = {topic: count * weight / total for topic, weight in weights.items()}
    quota = {topic: int(value) for topic, value in raw.items()}
    # 余数大的先补；同余数按名称定序，保证可复现。
    order = sorted(raw, key=lambda topic: (-(raw[topic] - quota[topic]), topic))
    for topic in order[: count - sum(quota.values())]:
        quota[topic] += 1
    targets = [topic for topic in sorted(quota) for _ in range(quota[topic])]
    rng.shuffle(targets)
    return targets


def _pick(
    candidates: list[Unit],
    *,
    topic: str,
    count: int,
    used_ids: set[str],
    used_years: Counter[int],
    keys: dict[str, float],
) -> Unit | None:
    """先按考点挑、再让年份分散，同题绝不重复。"""
    available = [unit for unit in candidates if used_ids.isdisjoint(unit.ids)]
    if not available:
        return None
    # 带材料的整块题要题数对得上，否则卷面题数就和蓝图不符了。
    same_count = [unit for unit in available if len(unit.questions) == count]
    if same_count:
        available = same_count
    preferred = [unit for unit in available if unit.topic == topic]
    return min(preferred or available, key=lambda unit: (used_years[unit.year], keys[unit.key]))


def _split_score(total: float, questions: tuple[PoolQuestion, ...]) -> tuple[float, ...]:
    """一个单位的题目分值：单题直接用卷面分值，整块题按原分值比例分摊到总目标分。"""
    if len(questions) == 1:
        return (total,)
    own = [_score(question) for question in questions]
    own_total = sum(own)
    if own_total <= 0:
        share = round(total / len(questions), 2)
        scores = [share] * len(questions)
    else:
        scores = [round(total * value / own_total, 2) for value in own]
    # 四舍五入的零头给第一题，保证和等于目标分总。
    scores[0] = round(total - sum(scores[1:]), 2)
    return tuple(scores)


def _blueprint(kind: str, items: tuple[ExamItem, ...], **extra: Any) -> dict[str, Any]:
    """组卷依据：题数、分值、年份和考点分布，`GET /bank/exams/{id}` 原样返回。"""
    years: Counter[str] = Counter(str(item.year) for item in items)
    topics: Counter[str] = Counter(item.topic for item in items)
    kinds: dict[str, dict[str, float]] = {}
    for item in items:
        entry = kinds.setdefault(item.kind, {"questions": 0, "score": 0.0})
        entry["questions"] += 1
        entry["score"] = round(entry["score"] + item.score, 2)
    blueprint: dict[str, Any] = {
        "rule": kind,
        "questions": len(items),
        "score_total": round(sum(item.score for item in items), 2),
        "kinds": [{"kind": name, **values} for name, values in kinds.items()],
        "years": dict(sorted(years.items())),
        "topics": dict(sorted(topics.items(), key=lambda pair: (-pair[1], pair[0]))),
        **extra,
    }
    if kind == "simulated":
        blueprint["note"] = (
            "仿真卷·题库拼卷：题数与分值对齐最近一年真题，考点按近十年频率加权，"
            "年份尽量分散，只抽已有题、不生成题目"
        )
    return blueprint


def subject_name(subject: str) -> str:
    return SUBJECTS.get(subject, subject)
