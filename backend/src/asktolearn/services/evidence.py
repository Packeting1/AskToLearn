"""Hydrate the retained quiz ledger without importing unrelated bank attempts."""

import sqlite3
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, datetime
from statistics import median
from typing import Literal

from asktolearn.bank.models import answer_choices
from asktolearn.bank.store import BankMissing, BankStore
from asktolearn.services.concepts import MAX_QUIZ_RESULTS
from asktolearn.services.drills import Drill
from asktolearn.services.learning import AnswerRecord, LearningStore

Source = Literal["chat", "bank", "grade", "exam", "drill"]


def source_of(key: str) -> Source:
    if key.startswith("bank:"):
        return "bank"
    if key.startswith("grade:"):
        return "grade"
    if key.startswith("exam:"):
        return "exam"
    if key.startswith("drill-"):
        return "drill"
    return "chat"


def labels(ids: tuple[int, ...], options: tuple[str, ...]) -> str:
    return (
        "、".join(
            f"{chr(65 + i)}「{options[i][:160]}」"
            if 0 <= i < len(options) and i < 26
            else "未知选项"
            for i in ids
        )
        or "未作答"
    )


@dataclass
class Evidence:
    row: AnswerRecord
    source: Source
    stem: str
    options: tuple[str, ...]
    given: tuple[int, ...] | None
    key: tuple[int, ...]
    question_id: str = ""
    detail: str = ""
    independent: bool | None = None
    transfer: bool = False
    confidence: str | None = None
    attempt_number: int | None = None

    def display(self) -> str:
        r = self.row
        time = f"{r.elapsed_ms / 1000:g} 秒" if r.elapsed_ms is not None else "未记录"
        selection = ""
        if self.given is not None and self.key:
            selection = f"所选 {labels(self.given, self.options)}"
            selection += f"，正确选项 {labels(self.key, self.options)}"
        elif not self.detail:
            selection = "未记录选择"
        number = f"保留记录中第{self.attempt_number}次" if self.attempt_number else ""
        return "｜".join(
            x
            for x in (
                r.id,
                r.at,
                self.source,
                number,
                "答对" if r.correct else "答错",
                self.stem[:400] or "（旧记录没有题目快照）",
                selection,
                f"用时 {time}",
                self.detail,
            )
            if x
        )


def records(
    learning: LearningStore,
    concept: str | None = None,
    source: Source | None = None,
    start: date | None = None,
    end: date | None = None,
    local: datetime | None = None,
) -> list[Evidence]:
    rows, _ = learning.answers(concept=concept, limit=MAX_QUIZ_RESULTS)
    result: list[Evidence] = []
    for row in rows:
        kind = source_of(row.id)
        if source and kind != source:
            continue
        if start or end:
            day = datetime.fromisoformat(row.at).astimezone(local.tzinfo if local else None).date()
            if (start and day < start) or (end and day > end):
                continue
        result.append(
            Evidence(
                row,
                kind,
                row.question or "",
                tuple(row.options or []),
                (row.choice,) if row.choice is not None else None,
                (row.answer,) if row.answer is not None else (),
            )
        )
    return result


def hydrate(rows: list[Evidence], learning: LearningStore, bank: BankStore | None) -> None:
    drills = {e.row.id.rsplit("-", 1)[0][6:] for e in rows if e.source == "drill"}
    by_id = {e.row.id: e for e in rows}
    if drills:
        for state in learning.selected_drills(list(drills)):
            drill = Drill.model_validate_json(state)
            for index, item in enumerate(drill.rounds, 1):
                entry = by_id.get(f"drill-{drill.id}-{index}")
                a = item.attempt
                if not entry or not a:
                    continue
                entry.transfer = index > 1
                entry.confidence = a.confidence
                entry.independent = not a.level and a.confidence == "sure"
                feedback = item.feedback
                entry.detail = (
                    f"第{index}轮 提示{a.level}级 改选{a.changes}次 把握度{a.confidence or '未填'}"
                    f" 学生思路：{(item.reasoning or '未填')[:400]}"
                    f" 上次反馈：{feedback.pattern + ' ' + feedback.feedback if feedback else '无'}"
                    f" 后续：{drill.next_step[:160]}"
                )
    bank_ids = [e.row.id for e in rows if e.source == "bank"]
    if bank_ids:
        for key, qid, stem, options, given, solution in learning.bank_snapshots(bank_ids):
            e = by_id[key]
            e.question_id, e.stem, e.options = qid, stem, tuple(options)
            e.given, e.key = tuple(given), tuple(solution)
    if bank:
        hydrate_bank(rows, bank, by_id)
    counts: Counter[str] = Counter()
    for entry in reversed(rows):
        if entry.question_id and entry.source in ("bank", "grade"):
            counts[entry.question_id] += 1
            entry.attempt_number = counts[entry.question_id]


def hydrate_bank(rows: list[Evidence], bank: BankStore, by_id: dict[str, Evidence]) -> None:
    try:
        ids = [e.row.id.split(":", 1)[1] for e in rows if e.source in ("bank", "grade")]
        for attempt, q in bank.attempt_details(ids):
            prefix = "grade:" if attempt.grade is not None else "bank:"
            entry = by_id.get(prefix + attempt.id)
            if not entry:
                continue
            entry.question_id = q.id
            if not entry.stem:
                entry.stem = "[当前题库版本] " + q.stem
                entry.options = q.options
                entry.given = tuple(attempt.choice) if attempt.choice is not None else None
                entry.key = answer_choices(q.answer)
            entry.detail = "已看答案" if attempt.viewed_answer else "未提前看答案"
            if attempt.grade is not None:
                entry.detail += f" 得分{attempt.score}/{attempt.max_score}"
                entry.detail += f" 学生作答：{(attempt.text or '无文字')[:400]}"
                entry.detail += f" 反馈：{str(attempt.grade.get('summary', ''))[:300]}"
        exams: dict[str, list[Evidence]] = defaultdict(list)
        for entry in rows:
            if entry.source == "exam":
                exams[entry.row.id.split(":", 2)[1]].append(entry)
        if exams:
            store = bank.exam_store()
            for exam_id, group in exams.items():
                exam = store.get(exam_id)
                if not exam or not exam.submitted_at:
                    continue
                questions = {q.id: q for q in store.questions(exam_id)}
                keys = store.keys(exam_id)
                answers = store.answers(exam_id)
                for entry in group:
                    qid = entry.row.id.split(":", 2)[-1]
                    question = questions.get(qid)
                    answer = answers.get(qid)
                    if not question or not answer:
                        continue
                    entry.question_id = qid
                    if not entry.stem:
                        entry.stem = question.stem
                        entry.options = question.options
                        choice = answer.choice
                        entry.given = (choice,) if isinstance(choice, int) else tuple(choice or [])
                        if qid in keys:
                            entry.key = answer_choices(keys[qid].answer)
                    entry.detail = f"试卷{exam.title} 第{question.number}题"
                    entry.detail += (
                        f" 得分{answer.score}/{question.score} {(answer.text or '')[:300]}"
                    )
    except (BankMissing, sqlite3.Error, OSError):
        for entry in rows:
            if entry.source in ("exam", "bank", "grade"):
                entry.detail += " 题库详情不可用"


def metrics(rows: list[Evidence]) -> dict[str, object]:
    times = [e.row.elapsed_ms for e in rows if e.row.elapsed_ms is not None]

    def fraction(group: list[Evidence]) -> str:
        return f"{sum(e.row.correct for e in group)}/{len(group)}" if group else "无样本"

    return {
        "作答数": len(rows),
        "正确": fraction(rows),
        "最近10次": fraction(rows[:10]),
        "短练无提示且有把握": fraction([e for e in rows if e.independent]),
        "短练迁移": fraction([e for e in rows if e.transfer]),
        "保留记录中首次题库作答": fraction([e for e in rows if e.attempt_number == 1]),
        "高把握错答": sum(e.confidence == "sure" and not e.row.correct for e in rows),
        "耗时样本": len(times),
        "中位秒": median(times) / 1000 if times else None,
        "平均秒": round(sum(times) / len(times) / 1000, 2) if times else None,
        "最近错答": next((e.row.at for e in rows if not e.row.correct), None),
        "最近无提示且有把握答对": next(
            (e.row.at for e in rows if e.independent and e.row.correct), None
        ),
    }


def mistakes(rows: list[Evidence]) -> dict[str, object]:
    patterns: dict[str, list[str]] = defaultdict(list)
    for e in rows:
        if e.row.correct:
            continue
        if e.confidence == "sure":
            patterns["有把握但答错"].append(e.row.id)
        if e.given is None or not e.key:
            continue
        if len(e.key) > 1 and len(e.given) == 1:
            patterns["多选只选一项"].append(e.row.id)
        for label, diff in [
            ("误选", set(e.given) - set(e.key)),
            ("漏选", set(e.key) - set(e.given)),
        ]:
            for i in sorted(diff):
                if 0 <= i < len(e.options):
                    patterns[label + " " + e.options[i][:120]].append(e.row.id)
    return {
        "作答数": len(rows),
        "错答数": sum(not e.row.correct for e in rows),
        "观察到的现象": [
            {"现象": k, "次数": len(ids), "最近依据": ids[:5]}
            for k, ids in sorted(patterns.items(), key=lambda x: -len(x[1]))[:15]
        ],
        "限制": "仅统计可核对的选项。相同文字不一定表示相同误解，请结合题干追问。",
    }
