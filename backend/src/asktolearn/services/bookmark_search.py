"""Bounded local exact/expanded match with optional semantic reranking."""

import asyncio
import math
from datetime import date

from asktolearn.bank.embeddings import Embedder
from asktolearn.services.notebook import Bookmark, NotebookStore


async def find_saved(
    store: NotebookStore,
    query: str,
    bookmark_id: int | None,
    conversation_id: str | None,
    start: date | None,
    end: date | None,
    limit: int,
    offset: int,
    synonyms: list[str],
    embedder: Embedder | None,
) -> tuple[list[Bookmark], int, str]:
    items, total = store.search(limit=100)
    for index in range(100, total, 100):
        items.extend(store.search(limit=100, offset=index)[0])
    candidates = [
        b
        for b in items
        if (bookmark_id is None or bookmark_id == b.id)
        and (not conversation_id or conversation_id == b.conversation_id)
        and (not start or b.created_at[:10] >= start.isoformat())
        and (not end or b.created_at[:10] <= end.isoformat())
    ]

    def content(item: Bookmark) -> str:
        return " ".join([item.title, item.note, item.text])

    terms = [q.strip().casefold() for q in [query, *synonyms] if q.strip()]
    matches = [
        b
        for b in candidates
        if not terms or bookmark_id or any(t in content(b).casefold() for t in terms)
    ]
    info = "按关键词和同义词匹配。"
    if embedder and query and not bookmark_id:
        extra = [b for b in candidates if b not in matches][:16]
        if extra:
            try:
                vectors = await asyncio.wait_for(
                    embedder.embed([query, *[content(b)[:600] for b in extra]]), timeout=8
                )

                def similarity(vec: list[float]) -> float:
                    base = vectors[0]
                    return sum(a * b for a, b in zip(base, vec, strict=True)) / (
                        math.hypot(*base) * math.hypot(*vec) or 1
                    )

                ranked = sorted(
                    zip(map(similarity, vectors[1:]), extra, strict=True), key=lambda pair: -pair[0]
                )
                matches.extend(b for score, b in ranked if score >= 0.55)
                info = "精确匹配优先，另对最近16条候选做语义检索，引用前核对原文。"
            except Exception:
                info = "语义查询不可用，已退回关键词。"
    return matches[offset : offset + limit], len(matches), info
