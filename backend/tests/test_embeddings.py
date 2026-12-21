"""语义检索：嵌入文本与指纹、嵌入请求、建索引的幂等与失效、混合检索、降级和工具。"""

import asyncio
import json
from collections.abc import Sequence
from pathlib import Path
from typing import Any, cast

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from pydantic_ai.messages import (
    ModelMessage,
    ModelRequest,
    ModelResponse,
    TextPart,
    ToolCallPart,
    ToolReturnPart,
)
from pydantic_ai.models.function import AgentInfo, FunctionModel

from asktolearn.agents.context import TutorAgent
from asktolearn.agents.tutor import build_tutor_agent
from asktolearn.app import create_app
from asktolearn.bank.embeddings import (
    MAX_TEXT_CHARS,
    EmbeddingUnavailable,
    OpenAICompatibleEmbedder,
    embedding_text,
    text_hash,
)
from asktolearn.bank.models import ImportedPaper, ImportedQuestion, ImportedSection, PublicQuestion
from asktolearn.bank.store import BankStore
from asktolearn.config import OFFLINE_MODEL, Settings
from asktolearn.services.admin_auth import AdminAuth

DIM = 8


def bag(text: str, dim: int = DIM) -> list[float]:
    """按字符做直方图：同一批字越接近，余弦越大。够验证合并和排序，不需要真实语义。"""
    values = [0.0] * dim
    for char in text:
        values[ord(char) % dim] += 1.0
    return values


class FakeEmbedder:
    def __init__(self, model: str = "fake-embed-1", *, failing: bool = False) -> None:
        self.model = model
        self.dimensions = 0
        self.failing = failing
        self.calls: list[list[str]] = []

    async def embed(self, texts: Sequence[str]) -> list[list[float]]:
        self.calls.append(list(texts))
        if self.failing:
            raise EmbeddingUnavailable("嵌入服务连不上")
        return [bag(text) for text in texts]


def _question(
    number: int,
    *,
    kind: str = "choice",
    stem: str | None = None,
    options: tuple[str, ...] = ("0", "1", "2", "3"),
    topic: str = "极限",
) -> ImportedQuestion:
    return ImportedQuestion(
        number=number,
        kind=kind,
        stem=stem or f"第 {number} 题：求极限",
        options=options if kind == "choice" else (),
        answer={"choices": [1]} if kind == "choice" else {"text": "参考答案"},
        score=4.0,
        topic=topic,
        tags=(topic,),
        explanation="解析",
    )


def _paper(subject: str, year: int, questions: list[ImportedQuestion]) -> ImportedPaper:
    return ImportedPaper(
        subject=subject,
        year=year,
        title=f"{year} {subject}",
        score_total=sum(question.score or 0 for question in questions),
        duration_min=180,
        source="fixture",
        sections=(
            ImportedSection(
                title="一、选择题",
                kind="choice",
                score=sum(question.score or 0 for question in questions),
                questions=tuple(questions),
            ),
        ),
    )


def _seed(tmp_path: Path) -> BankStore:
    store = BankStore(tmp_path / "bank.db", tmp_path / "bank-assets")
    store.save_paper(
        _paper(
            "math2",
            2016,
            [
                _question(1, stem="求 $\\lim_{x\\to 0}\\frac{\\sin x}{x}$ 的值"),
                _question(
                    2, kind="solution", stem="用拉格朗日中值定理证明不等式", topic="中值定理"
                ),
            ],
        )
    )
    store.save_paper(
        _paper(
            "politics",
            2016,
            [
                _question(3, kind="single", topic="实践观点", stem="马克思主义哲学的实践观点"),
                # 作废的题不建索引，也不出现在检索结果里。
                _question(4, kind="single", topic="作废", stem="这道题作废了"),
            ],
        )
    )
    store.patch("politics-2016-4", retired=True)
    return store


def _client(
    tmp_path: Path,
    embedder: FakeEmbedder | None,
    monkeypatch: pytest.MonkeyPatch | None = None,
    **overrides: Any,
) -> TestClient:
    """`embedder` 为 None 时按「没配嵌入」建应用；给了就把 build_embedder 换成它。"""
    embedding: dict[str, Any] = (
        {"embedding_base_url": "https://embed.example/v1", "embedding_model": "fake-embed-1"}
        if embedder is not None
        else {}
    )
    settings = Settings(
        llm_model=OFFLINE_MODEL,
        bank_path=tmp_path / "bank.db",
        bank_assets=tmp_path / "bank-assets",
        **embedding,
        **overrides,
    )
    if embedder is not None:
        assert monkeypatch is not None

        def build(_settings: Settings, _client: httpx.AsyncClient) -> FakeEmbedder:
            return embedder

        monkeypatch.setattr("asktolearn.runtime.build_embedder", build)
    return TestClient(create_app(settings))


# ---- 嵌入文本与指纹 ----


def _public(stem: str, options: tuple[str, ...] = ("甲", "乙")) -> PublicQuestion:
    return PublicQuestion(
        id="math2-2019-3",
        paper_id="math2-2019",
        section_id="math2-2019-s1",
        subject="math2",
        year=2019,
        number=3,
        kind="choice",
        score=4.0,
        stem=stem,
        options=options,
        images=(),
        tags=("极限",),
        topic="极限",
        chapter=None,
        verify="ok",
        retired=False,
    )


def test_the_embedding_text_drops_markup_and_keeps_the_words() -> None:
    text = embedding_text(
        _public("求 ![题图](/bank/assets/math2/2019/a.png) $\\lim x$ 的值"), "某段材料"
    )

    assert "数学二 2019 年第 3 题" in text
    assert "考点：极限" in text
    assert "求" in text and "的值" in text
    assert "/bank/assets" not in text and "$" not in text
    assert "材料：某段材料" in text
    assert "选项：甲；乙" in text


def test_a_long_question_is_clipped_to_the_budget() -> None:
    text = embedding_text(_public("长题干" * 2000))

    assert len(text) == MAX_TEXT_CHARS


def test_the_hash_covers_the_text_and_the_model() -> None:
    assert text_hash("同一个题面", "m1") == text_hash("同一个题面", "m1")
    assert text_hash("同一个题面", "m1") != text_hash("另一个题面", "m1")
    # 换了模型要重嵌，所以模型名也算进指纹。
    assert text_hash("同一个题面", "m1") != text_hash("同一个题面", "m2")
    # 只改维度不改模型名时，旧向量长度对不上会被跳过；指纹带维度才会自动重嵌。
    assert text_hash("同一个题面", "m1", 64) != text_hash("同一个题面", "m1", 128)


# ---- 嵌入请求 ----


def _embedder(handler: Any, **kwargs: Any) -> OpenAICompatibleEmbedder:
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return OpenAICompatibleEmbedder(
        client, base_url="https://embed.example/v1/", model="m", **kwargs
    )


def test_the_request_carries_the_model_batch_and_dimensions() -> None:
    seen: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["body"] = json.loads(request.content)
        seen["auth"] = request.headers.get("authorization")
        # 故意倒序返回：向量必须按 index 配回各自的文本。
        return httpx.Response(
            200,
            json={
                "data": [
                    {"index": 1, "embedding": [0.0, 2.0]},
                    {"index": 0, "embedding": [1.0, 0.0]},
                ]
            },
        )

    embedder = _embedder(handler, api_key=SecretStr("k"), dimensions=2)

    assert asyncio.run(embedder.embed(["甲", "乙"])) == [[1.0, 0.0], [0.0, 2.0]]
    assert seen["url"] == "https://embed.example/v1/embeddings"
    assert seen["body"] == {"model": "m", "input": ["甲", "乙"], "dimensions": 2}
    assert seen["auth"] == "Bearer k"


def test_without_dimensions_the_field_is_not_sent() -> None:
    seen: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["body"] = json.loads(request.content)
        return httpx.Response(200, json={"data": [{"index": 0, "embedding": [1.0]}]})

    asyncio.run(_embedder(handler, dimensions=0).embed(["甲"]))

    assert "dimensions" not in seen["body"]
    assert seen["body"]["model"] == "m"


def test_an_error_response_becomes_embedding_unavailable() -> None:
    def handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(401, text="invalid api key")

    with pytest.raises(EmbeddingUnavailable) as error:
        asyncio.run(_embedder(handler).embed(["甲"]))

    assert "401" in str(error.value)


def test_a_connection_failure_becomes_embedding_unavailable() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    with pytest.raises(EmbeddingUnavailable):
        asyncio.run(_embedder(handler).embed(["甲"]))


def test_a_payload_without_data_is_unavailable() -> None:
    def handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"ok": True})

    with pytest.raises(EmbeddingUnavailable):
        asyncio.run(_embedder(handler).embed(["甲"]))


# ---- 建索引 ----


def _indexed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, embedder: FakeEmbedder | None = None
) -> tuple[TestClient, FakeEmbedder]:
    _seed(tmp_path)
    chosen = embedder or FakeEmbedder()
    client = _client(tmp_path, chosen, monkeypatch)
    client.post("/bank/embeddings/index", json={})
    return client, chosen


def test_indexing_writes_vectors_and_only_does_it_once(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _seed(tmp_path)
    embedder = FakeEmbedder()
    client = _client(tmp_path, embedder, monkeypatch)

    first = client.post("/bank/embeddings/index", json={})
    assert first.status_code == 200
    # 作废的那道题不嵌。
    assert first.json() == {"embedded": 3, "skipped": 0, "failed": 0, "remaining": 0}
    status = client.get("/bank/embeddings/status").json()
    assert status["configured"] is True
    assert status["model"] == "fake-embed-1"
    assert (status["questions"], status["embedded"]) == (3, 3)

    again = client.post("/bank/embeddings/index", json={}).json()
    assert again == {"embedded": 0, "skipped": 3, "failed": 0, "remaining": 0}
    assert len(embedder.calls) == 1


def test_status_reports_coverage_dimensions_and_the_last_index_time(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _seed(tmp_path)
    embedder = FakeEmbedder()
    embedder.dimensions = 1024
    client = _client(tmp_path, embedder, monkeypatch)

    before = client.get("/bank/embeddings/status").json()
    assert before == {
        "configured": True,
        "model": "fake-embed-1",
        "questions": 3,
        "embedded": 0,
        "dimensions": 1024,
        "last_indexed_at": None,
        "coverage": 0.0,
    }

    client.post("/bank/embeddings/index", json={"limit": 2})
    partly = client.get("/bank/embeddings/status").json()
    assert partly["embedded"] == 2
    # 2 / 3，保留四位小数。
    assert partly["coverage"] == 0.6667
    assert isinstance(partly["last_indexed_at"], str) and partly["last_indexed_at"]

    client.post("/bank/embeddings/index", json={"limit": 2})
    done = client.get("/bank/embeddings/status").json()
    assert (done["embedded"], done["coverage"]) == (3, 1.0)

    # 换模型后，旧向量不算覆盖率，也没有「这个模型」的建索引时间。
    embedder.model = "fake-embed-2"
    switched = client.get("/bank/embeddings/status").json()
    assert switched["model"] == "fake-embed-2"
    assert (switched["embedded"], switched["coverage"]) == (0, 0.0)
    assert switched["last_indexed_at"] is None


def test_status_with_an_empty_bank_has_no_coverage(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # 导入了试卷但一道题都没有：覆盖率按 0 算，不能除零。
    store = BankStore(tmp_path / "bank.db", tmp_path / "bank-assets")
    store.save_paper(_paper("math2", 2016, []))
    client = _client(tmp_path, FakeEmbedder(), monkeypatch)

    status = client.get("/bank/embeddings/status").json()
    assert (status["questions"], status["embedded"], status["coverage"]) == (0, 0, 0.0)
    assert status["last_indexed_at"] is None


def test_a_new_model_or_force_reembeds_everything(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, embedder = _indexed(tmp_path, monkeypatch)

    embedder.model = "fake-embed-2"
    changed = client.post("/bank/embeddings/index", json={}).json()
    assert changed["embedded"] == 3
    assert client.get("/bank/embeddings/status").json()["embedded"] == 3

    forced = client.post("/bank/embeddings/index", json={"force": True}).json()
    assert forced["embedded"] == 3 and forced["skipped"] == 0


def test_a_limit_reports_what_is_left(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, FakeEmbedder(), monkeypatch)

    first = client.post("/bank/embeddings/index", json={"limit": 2}).json()
    assert first == {"embedded": 2, "skipped": 0, "failed": 0, "remaining": 1}

    rest = client.post("/bank/embeddings/index", json={"limit": 200}).json()
    assert rest["embedded"] == 1 and rest["remaining"] == 0


def test_a_paging_call_continues_where_the_last_one_stopped(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = BankStore(tmp_path / "bank.db", tmp_path / "bank-assets")
    store.save_paper(_paper("math2", 2016, [_question(number) for number in range(1, 11)]))
    client = _client(tmp_path, FakeEmbedder(), monkeypatch)

    first = client.post("/bank/embeddings/index", json={"limit": 4}).json()
    assert (first["embedded"], first["remaining"]) == (4, 6)
    second = client.post("/bank/embeddings/index", json={"limit": 4}).json()
    assert (second["embedded"], second["remaining"]) == (4, 2)
    third = client.post("/bank/embeddings/index", json={"limit": 4}).json()
    assert (third["embedded"], third["remaining"]) == (2, 0)
    assert client.get("/bank/embeddings/status").json()["embedded"] == 10


def test_an_edited_stem_is_reembedded(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    client, _ = _indexed(tmp_path, monkeypatch)

    client.patch("/bank/questions/math2-2016-1", json={"stem": "改过的题干：求导"})

    assert client.post("/bank/embeddings/index", json={}).json()["embedded"] == 1


def test_the_batches_cover_every_question(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _, embedder = _indexed(tmp_path, monkeypatch)

    assert sum(len(batch) for batch in embedder.calls) == 3


# ---- 未配置与降级 ----


def test_without_an_embedder_the_endpoints_are_501(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, None)

    assert client.get("/bank/embeddings/status").status_code == 501
    assert client.post("/bank/embeddings/index", json={}).status_code == 501
    assert client.get("/capabilities").json()["embedding"] is False


def test_with_an_embedder_capabilities_say_so(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _seed(tmp_path)

    assert (
        _client(tmp_path, FakeEmbedder(), monkeypatch).get("/capabilities").json()["embedding"]
        is True
    )


def test_the_query_instruction_only_wraps_the_search_query(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _seed(tmp_path)
    client = _client(
        tmp_path,
        FakeEmbedder(),
        monkeypatch,
        embedding_query_instruction="为这个句子生成表示以用于检索相关文章：",
    )
    assert client.post("/bank/embeddings/index", json={}).json()["embedded"] == 3
    embedder = cast(FakeEmbedder, client.app.state.services.embedder)  # type: ignore[attr-defined]
    assert embedder is not None
    # 索引侧不加 instruction。
    assert all("Instruct:" not in text for batch in embedder.calls for text in batch)

    embedder.calls.clear()
    body = client.get("/bank/search", params={"q": "极限"}).json()

    assert body["semantic"] is True
    assert embedder.calls == [["Instruct: 为这个句子生成表示以用于检索相关文章：\nQuery: 极限"]]


def test_search_falls_back_to_keywords_without_an_embedder(tmp_path: Path) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, None)

    body = client.get("/bank/search", params={"q": "中值定理"}).json()

    assert body["semantic"] is False
    assert [hit["question"]["id"] for hit in body["results"]] == ["math2-2016-2"]
    assert body["total"] == 1


def test_search_falls_back_when_the_embedding_service_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _seed(tmp_path)
    client = _client(tmp_path, FakeEmbedder(failing=True), monkeypatch)

    body = client.get("/bank/search", params={"q": "中值定理"}).json()

    assert body["semantic"] is False
    assert [hit["question"]["id"] for hit in body["results"]] == ["math2-2016-2"]


# ---- 配置页的测试按钮 ----


def test_the_admin_probe_reports_the_dimensions() -> None:
    def handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"data": [{"index": 0, "embedding": [1.0, 0.0, 0.0]}]})

    client = TestClient(
        create_app(
            Settings(llm_model=OFFLINE_MODEL),
            admin_auth=AdminAuth("admin", "admin-secret"),
        ),
        "http://localhost",
    )
    client.app.state.http_client = httpx.AsyncClient(  # type: ignore[attr-defined]
        transport=httpx.MockTransport(handler)
    )
    login = client.post(
        "/admin/api/login", json={"username": "admin", "password": "admin-secret"}
    )
    auth = {"Authorization": f"Bearer {login.json()['token']}"}

    result = client.post(
        "/admin/api/test/embedding",
        json={"values": {"embedding_base_url": "https://embed.example/v1", "embedding_model": "m"}},
        headers=auth,
    ).json()

    assert result["ok"] is True
    assert result["dimensions"] == 3
    assert "3 维" in result["message"]


# ---- 混合检索 ----


def test_a_keyword_and_semantic_hit_is_marked_as_both(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, _ = _indexed(tmp_path, monkeypatch)

    body = client.get("/bank/search", params={"q": "中值定理"}).json()

    assert body["semantic"] is True
    assert body["results"][0]["matched"] == "both"
    assert body["results"][0]["question"]["id"] == "math2-2016-2"
    # 结果和列表接口一样不带答案。
    assert "answer" not in body["results"][0]["question"]


def test_semantic_only_hits_are_found_by_meaning(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, _ = _indexed(tmp_path, monkeypatch)

    # 「柯西」不在任何题干里（关键词搜不到），但和「拉格朗日中值定理」那题字面很接近。
    body = client.get("/bank/search", params={"q": "柯西中值定理"}).json()

    assert body["results"][0]["question"]["id"] == "math2-2016-2"
    assert body["results"][0]["matched"] == "semantic"


def test_retired_questions_never_show_up_in_search(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, _ = _indexed(tmp_path, monkeypatch)

    body = client.get("/bank/search", params={"q": "作废"}).json()

    assert "politics-2016-4" not in {hit["question"]["id"] for hit in body["results"]}


def test_search_can_be_scoped_to_one_subject(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, _ = _indexed(tmp_path, monkeypatch)

    body = client.get("/bank/search", params={"q": "极限", "subject": "politics"}).json()

    assert all(hit["question"]["subject"] == "politics" for hit in body["results"])


# ---- Agent 工具 ----


def _run(agent: TutorAgent, tool: str, args: dict[str, Any]) -> str:
    results: list[Any] = []

    def reply(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        last = messages[-1]
        returns = (
            [part.content for part in last.parts if isinstance(part, ToolReturnPart)]
            if isinstance(last, ModelRequest)
            else []
        )
        if returns:
            results.extend(returns)
            return ModelResponse(parts=[TextPart("好")])
        return ModelResponse(parts=[ToolCallPart(tool, args)])

    with agent.override(model=FunctionModel(reply)):
        agent.run_sync("你好")
    (result,) = results
    return str(result)


def test_semantic_search_needs_an_embedder(tmp_path: Path) -> None:
    store = _seed(tmp_path)
    names: list[set[str]] = []

    def reply(_messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        names.append({tool.name for tool in info.function_tools})
        return ModelResponse(parts=[TextPart("好")])

    agent = build_tutor_agent(Settings(llm_model="mock"), bank=store)
    with agent.override(model=FunctionModel(reply)):
        agent.run_sync("你好")

    assert "semantic_search" not in names[0]
    assert "search_questions" in names[0]


def test_the_tool_reports_ranked_questions_with_answers(tmp_path: Path) -> None:
    store = _seed(tmp_path)
    embedder = FakeEmbedder()
    asyncio.run(_index(store, embedder))
    agent = build_tutor_agent(Settings(llm_model="mock"), bank=store, embedder=embedder)

    text = _run(agent, "semantic_search", {"query": "实践观点", "limit": 2})

    assert "相关度 1.00" in text
    assert "[politics-2016-3]" in text
    assert "参考答案" in text


async def _index(store: BankStore, embedder: FakeEmbedder) -> None:
    from asktolearn.bank.embeddings import index_questions

    await index_questions(store, embedder)
