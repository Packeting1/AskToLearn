"""题目向量的建索引与语义检索。

向量是 float32 的小端字节（`array("f")`），存在题库的 `question_embeddings` 表里；不引 numpy。
检索时关键词和向量两路各取一批，用 RRF 合并；嵌入服务不可用时只用关键词，不让搜索失败。
"""

import asyncio
import hashlib
import logging
import re
from array import array
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Literal, Protocol, cast

import httpx
from pydantic import SecretStr

from asktolearn.bank.models import SUBJECTS, PublicQuestion, Question
from asktolearn.bank.store import BankStore
from asktolearn.config import Settings

logger = logging.getLogger(__name__)

# 嵌入服务偶尔很慢；超过这个时间就当它不可用，退回关键词检索。
EMBEDDING_TIMEOUT = 30.0
DEFAULT_BATCH = 32
# 两路各取多少条参与合并。再多的没进前几名，对 RRF 的贡献也可以忽略。
KEYWORD_LIMIT = 50
SEMANTIC_LIMIT = 50
# RRF 的平滑常数，和常见实现一致：头部名次之间的差距被拉开，尾部几乎一样。
RRF_K = 60
# 一道题的嵌入文本上限：卷子里题多，太长只会多花钱，召回想不出会更好。
MAX_TEXT_CHARS = 1200

_IMAGE = re.compile(r"!\[[^\]]*\]\([^)]*\)")
_MATH_MARKS = re.compile(r"\${1,2}")
_SPACES = re.compile(r"[ \t\u3000]+")


class EmbeddingUnavailable(Exception):
    """嵌入服务连不上、报错或返回了看不懂的内容。调用方据此降级为关键词检索。"""


class Embedder(Protocol):
    model: str
    # 模型支持按维度截断时这里是非零值；指纹要用它，只改维度也能触发重嵌。
    dimensions: int

    async def embed(self, texts: Sequence[str]) -> list[list[float]]: ...


class OpenAICompatibleEmbedder:
    def __init__(
        self,
        client: httpx.AsyncClient,
        *,
        base_url: str,
        model: str,
        api_key: SecretStr | None = None,
        dimensions: int = 0,
    ) -> None:
        self._client = client
        self._url = f"{base_url.rstrip('/')}/embeddings"
        self._api_key = api_key
        self.model = model
        self.dimensions = dimensions

    def _headers(self) -> dict[str, str]:
        if self._api_key is None:
            return {}
        return {"Authorization": f"Bearer {self._api_key.get_secret_value()}"}

    async def embed(self, texts: Sequence[str]) -> list[list[float]]:
        if not texts:
            return []
        body: dict[str, object] = {"model": self.model, "input": list(texts)}
        if self.dimensions:
            body["dimensions"] = self.dimensions
        try:
            async with asyncio.timeout(EMBEDDING_TIMEOUT):
                response = await self._client.post(self._url, headers=self._headers(), json=body)
            if response.is_error:
                raise EmbeddingUnavailable(
                    f"嵌入服务返回了错误（HTTP {response.status_code}）："
                    f"{response.text.strip()[:200]}"
                )
            payload: object = response.json()
        except TimeoutError as error:
            raise EmbeddingUnavailable(
                f"嵌入服务在 {EMBEDDING_TIMEOUT:.0f} 秒内没有返回"
            ) from error
        except httpx.HTTPError as error:
            raise EmbeddingUnavailable("无法连接嵌入服务") from error
        except ValueError as error:
            raise EmbeddingUnavailable("嵌入服务返回了无法解析的内容") from error
        return _vectors(payload)


def _vectors(payload: object) -> list[list[float]]:
    """按返回里的 index 排好序；顺序不对会让向量配到别的题上。"""
    items = cast("dict[str, object]", payload).get("data") if isinstance(payload, dict) else None
    if not isinstance(items, list):
        raise EmbeddingUnavailable("嵌入服务返回的内容里没有 data")
    ordered: list[tuple[int, list[float]]] = []
    for position, item in enumerate(cast("list[object]", items)):
        if not isinstance(item, dict):
            raise EmbeddingUnavailable("嵌入服务返回的内容无法解析")
        entry = cast("dict[str, object]", item)
        raw = entry.get("embedding")
        index = entry.get("index", position)
        if not isinstance(raw, list) or not isinstance(index, int):
            raise EmbeddingUnavailable("嵌入服务返回的内容无法解析")
        ordered.append((index, [float(value) for value in cast("list[float]", raw)]))
    ordered.sort(key=lambda pair: pair[0])
    return [vector for _, vector in ordered]


def build_embedder(settings: Settings, client: httpx.AsyncClient) -> Embedder | None:
    """地址和模型都配了才启用；只配一半按未配置处理，不影响启动和保存。"""
    if settings.embedding_base_url is None or settings.embedding_model is None:
        return None
    return OpenAICompatibleEmbedder(
        client,
        base_url=settings.embedding_base_url,
        model=settings.embedding_model,
        api_key=settings.embedding_api_key,
        dimensions=settings.embedding_dimensions,
    )


async def embed_one(embedder: Embedder, text: str) -> list[float]:
    vectors = await embedder.embed([text])
    if not vectors:
        raise EmbeddingUnavailable("嵌入服务没有返回向量")
    return vectors[0]


def embedding_text(question: PublicQuestion, material: str | None = None) -> str:
    """一道题喂给嵌入服务的文字：科目、年份、题型、考点、题干、材料、选项文字。

    图片地址、`$` 公式符号对语义没有帮助，去掉；材料放在题干后面，完形和阅读靠它区分篇章。
    """
    name = SUBJECTS.get(question.subject, question.subject)
    lines = [
        f"{name} {question.year} 年第 {question.number} 题",
        f"题型：{question.kind}",
        f"考点：{question.topic or '无'}",
        f"题干：{_plain(question.stem)}",
    ]
    if material:
        lines.append(f"材料：{_plain(material)}")
    if question.options:
        lines.append("选项：" + "；".join(_plain(option) for option in question.options))
    return " ".join(line for line in lines if line)[:MAX_TEXT_CHARS]


def _plain(text: str) -> str:
    text = _IMAGE.sub(" ", text)
    text = _MATH_MARKS.sub("", text)
    return _SPACES.sub(" ", " ".join(text.split())).strip()


def text_hash(text: str, model: str, dimensions: int = 0) -> str:
    """题面、模型或维度变了就要重嵌，三者都算进指纹。

    维度不改模型名时，旧向量长度对不上、`_rank` 会跳过它；指纹里带维度才会自动重嵌。
    """
    return hashlib.sha256(f"{model}\n{dimensions}\n{text}".encode()).hexdigest()


def pack(vector: Sequence[float]) -> bytes:
    return array("f", vector).tobytes()


def unpack(blob: bytes) -> array[float]:
    values = array("f")
    values.frombytes(blob)
    return values


@dataclass(frozen=True)
class IndexStats:
    embedded: int
    # 文本没变、已是最新的。
    skipped: int
    # 服务没给出这一条（向量为空或条数对不上）。
    failed: int
    # 还没处理到的题数；分批建索引时用它推进。
    remaining: int


async def index_questions(
    store: BankStore,
    embedder: Embedder,
    *,
    subject: str | None = None,
    force: bool = False,
    batch: int = DEFAULT_BATCH,
    limit: int | None = None,
) -> IndexStats:
    """按 id 顺序分批建索引，`limit` 限制这一次最多嵌多少道题。

    `limit` 数的是**真正嵌了多少**，跳过（已经是最新的）不占额度，所以停在中途的调用
    再调一次就能接着从前面扫过去把剩下的做完；`force` 时每道题都要重嵌，也一样收敛。
    超过 `EMBEDDING_TIMEOUT` 或服务报错时抛 `EmbeddingUnavailable`：调用方要能看到失败，
    而不是以为索引建好了。
    """
    total, _ = store.embedding_counts(model=embedder.model, subject=subject)
    embedded = skipped = failed = visited = 0
    after = ""
    while limit is None or embedded < limit:
        size = batch if limit is None else min(batch, limit - embedded)
        candidates = store.embedding_candidates(
            model=embedder.model, subject=subject, after=after, limit=size
        )
        if not candidates:
            break
        after = candidates[-1][0].id
        visited += len(candidates)
        pending: list[tuple[str, str, str]] = []
        for question, material, stored in candidates:
            text = embedding_text(question, material)
            digest = text_hash(text, embedder.model, embedder.dimensions)
            if not force and digest == stored:
                skipped += 1
                continue
            pending.append((question.id, text, digest))
        if not pending:
            continue
        vectors = await embedder.embed([text for _, text, _ in pending])
        if len(vectors) != len(pending):
            failed += len(pending)
            continue
        rows: list[tuple[str, str, str, int, bytes, str]] = []
        now = _now()
        for (question_id, _, digest), vector in zip(pending, vectors, strict=True):
            if not vector:
                failed += 1
                continue
            rows.append((question_id, embedder.model, digest, len(vector), pack(vector), now))
        store.save_embeddings(rows)
        embedded += len(rows)
    return IndexStats(
        embedded=embedded,
        skipped=skipped,
        failed=failed,
        remaining=max(0, total - visited),
    )


@dataclass(frozen=True)
class SearchHit:
    question: Question
    score: float
    matched: Literal["keyword", "semantic", "both"]


@dataclass(frozen=True)
class SearchResult:
    hits: tuple[SearchHit, ...]
    # 两路合起来有多少道不同的题（截断前）。
    total: int
    # 这一次有没有用上语义。
    semantic: bool


async def search(
    store: BankStore,
    embedder: Embedder | None,
    query: str,
    *,
    subject: str | None = None,
    limit: int = 10,
    query_instruction: str | None = None,
) -> SearchResult:
    keyword = store.search_keywords(query, subject=subject, limit=KEYWORD_LIMIT)
    semantic: list[Question] = []
    used = False
    if embedder is not None:
        # 有的模型要求查询侧带 instruction（索引侧不带）；只影响这一次查询向量，不进指纹。
        instruction = (query_instruction or "").strip()
        text = f"Instruct: {instruction}\nQuery: {query}" if instruction else query
        try:
            vector = await embed_one(embedder, text)
        except EmbeddingUnavailable:
            logger.warning("嵌入失败，这次只用关键词检索", exc_info=True)
        else:
            used = True
            semantic = await asyncio.to_thread(_rank, store, embedder.model, subject, vector)
    return _merge(keyword, semantic, limit=limit, semantic_used=used)


def _rank(
    store: BankStore, model: str, subject: str | None, vector: Sequence[float]
) -> list[Question]:
    """余弦相似度前 `SEMANTIC_LIMIT` 道。纯 Python 点积放线程里跑，别堵事件循环。"""
    norm = sum(value * value for value in vector) ** 0.5
    if norm == 0:
        return []
    scored: list[tuple[float, str]] = []
    for question_id, blob in store.embedding_vectors(model=model, subject=subject):
        other = unpack(blob)
        if len(other) != len(vector):
            continue  # 换过模型或维度，向量之间没法比
        dot = sum(a * b for a, b in zip(vector, other, strict=True))
        length = sum(value * value for value in other) ** 0.5
        if length:
            scored.append((dot / (norm * length), question_id))
    scored.sort(reverse=True)
    top = [question_id for _, question_id in scored[:SEMANTIC_LIMIT]]
    found = store.find_by_ids(top)
    return [found[question_id] for question_id in top if question_id in found]


def _merge(
    keyword: Sequence[Question], semantic: Sequence[Question], *, limit: int, semantic_used: bool
) -> SearchResult:
    """RRF：每路按名次给 1/(60+rank)，两路的分数相加。"""
    scores: dict[str, float] = {}
    sources: dict[str, set[str]] = {}
    questions: dict[str, Question] = {}
    for name, items in (("keyword", keyword), ("semantic", semantic)):
        for rank, question in enumerate(items, start=1):
            questions.setdefault(question.id, question)
            scores[question.id] = scores.get(question.id, 0.0) + 1.0 / (RRF_K + rank)
            sources.setdefault(question.id, set()).add(name)
    ordered = sorted(scores, key=lambda question_id: (-scores[question_id], question_id))
    hits = tuple(
        SearchHit(
            question=questions[question_id],
            score=round(scores[question_id], 4),
            matched=cast(
                "Literal['keyword', 'semantic', 'both']",
                "both" if len(sources[question_id]) > 1 else next(iter(sources[question_id])),
            ),
        )
        for question_id in ordered[:limit]
    )
    return SearchResult(hits=hits, total=len(ordered), semantic=semantic_used)


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")
