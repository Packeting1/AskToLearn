"""按掌握度挑真题：学生薄弱或到期的知识点 → 题库里同一考点下还没做对的题。

学习存储里的概念名就是作答时题目的考点（展示名），所以和题库的考点按归并键对上即可。
"""

import random
from collections.abc import Collection, Sequence
from dataclasses import dataclass

from asktolearn.bank.models import Question
from asktolearn.bank.store import BankStore
from asktolearn.bank.topics import canonical

MAX_FOCUS = 12


@dataclass(frozen=True)
class Recommendation:
    questions: list[Question]
    # 这次真正对上的薄弱考点（题库里的展示名）；空就是没有依据，题是随机挑的。
    topics: list[str]

    @property
    def fallback(self) -> bool:
        return not self.topics


def recommend(
    bank: BankStore,
    focus: Sequence[str],
    *,
    subject: str | None = None,
    limit: int = 10,
    exclude: Collection[str] = (),
    askable: bool = False,
    rng: random.Random | None = None,
    purpose: str = "reinforcement",
    exclude_seen: bool = False,
    keyword: str = "",
) -> Recommendation:
    """`focus` 是薄弱 / 到期知识点的名字，越靠前越该练。

    先给这些考点下做错过的题，再给没做过的；最近一次答对的不再推。不够时从别的考点补，
    补题不加权重：按题抽样，题多的考点自然被抽到得多，就是「按考点权重」。
    """
    rng = rng or random.Random()
    wanted = {canonical(name) for name in focus[:MAX_FOCUS] if name}
    pool = bank.recommend_pool(subject=subject, askable=askable)
    if exclude_seen:
        pool = [x for x in pool if x[3] is None]
    if keyword:
        hits = {q.id for q in bank.search_keywords(keyword, subject=subject, limit=100)}
        pool = [x for x in pool if x[0] in hits]
    topics = {key: shown for _, key, shown, _ in pool if key in wanted}
    open_items = [item for item in pool if item[3] != 1 and item[0] not in exclude]
    if not open_items:
        # 全做对了就不再藏着：宁可重做，也别返回空列表。
        open_items = [item for item in pool if item[0] not in exclude]
    weak = [item for item in open_items if item[1] in topics]
    # 同一档内随机：做错过的先来，没做过的其次。
    weak.sort(key=lambda item: (item[3] != 0, rng.random()))
    rest = [item for item in open_items if item[1] not in topics]
    rng.shuffle(rest)
    if purpose in ("diagnostic", "transfer", "prerequisite"):
        weak.sort(key=lambda x: x[3] is not None)
    elif purpose in ("confidence", "retention"):
        weak = [x for x in pool if x[1] in topics and x[0] not in exclude]
        weak.sort(key=lambda x: (x[3] is None, rng.random()))
    elif purpose == "exam":
        rng.shuffle(weak)
    elif purpose in ("speed", "discrimination"):
        candidates = bank.find_by_ids([x[0] for x in weak[:80]])
        weak.sort(
            key=lambda x: (
                (
                    len(candidates[x[0]].stem)
                    if purpose == "speed"
                    else -len(candidates[x[0]].options)
                )
                if x[0] in candidates
                else 100000
            )
        )
    ids = [item[0] for item in (weak + rest)[:limit]]
    found = bank.find_by_ids(ids)
    return Recommendation(
        questions=[found[question_id] for question_id in ids if question_id in found],
        topics=list(dict.fromkeys(topics[key] for key in _ordered(focus, topics))),
    )


def _ordered(focus: Sequence[str], topics: dict[str, str]) -> list[str]:
    """命中的考点按 focus 里的先后排，说明口径时最该练的在前。"""
    return [key for key in dict.fromkeys(canonical(name) for name in focus) if key in topics]
