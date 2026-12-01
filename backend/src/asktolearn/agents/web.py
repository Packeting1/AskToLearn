"""联网工具：Pydantic AI 自带的 WebSearch / WebFetch 能力。

模型自己支持联网时（如 OpenAI Responses、Anthropic、Google）直接用模型的，来源由适配器从引用里取；
否则退回这里配置的本地搜索引擎或网页抓取。本地工具的结果会附上 `source-url`，
前端据此在回答下面显示“来源”。
"""

import functools
from collections.abc import Awaitable, Callable
from typing import Any, cast

from pydantic_ai import Tool, ToolReturn
from pydantic_ai.capabilities import AbstractCapability, WebFetch, WebSearch
from pydantic_ai.ui.vercel_ai.response_types import SourceUrlChunk

from asktolearn.config import Settings

WEB_INSTRUCTIONS = """\
- 题目或概念需要最新信息、具体出处（如招生政策、真题年份）时，可以联网查证，回答里写明来源；
  不需要联网就能讲清楚的知识点不要搜索。
"""


def _links(result: object) -> list[tuple[str, str | None]]:
    """取出工具结果里的网址和标题。

    搜索结果是字典列表（DuckDuckGo 的网址叫 href，Tavily 叫 url），网页抓取是单个字典；
    抓到图片等二进制内容时不是字典，没有网址可引。
    """
    items = cast("list[object]", result) if isinstance(result, list) else [result]
    links: list[tuple[str, str | None]] = []
    for item in items:
        if isinstance(item, dict):
            fields = cast("dict[str, Any]", item)
            if url := fields.get("url") or fields.get("href"):
                links.append((str(url), fields.get("title") or None))
    return links


def _with_sources(tool: Tool[None]) -> Tool[None]:
    """包一层，把工具结果里的网址作为来源附在 metadata 上（只给前端，不会发给模型）。"""
    inner: Callable[..., Any] = tool.function

    @functools.wraps(inner)
    async def run(*args: Any, **kwargs: Any) -> ToolReturn:
        result = await inner(*args, **kwargs)
        sources = [
            SourceUrlChunk(source_id=url, url=url, title=title) for url, title in _links(result)
        ]
        return ToolReturn(result, metadata=sources)

    return Tool(run, name=tool.name, description=tool.description)


def search_tool(settings: Settings) -> Tool[None] | None:
    """按配置创建本地搜索工具；没开启联网搜索时返回 None。"""
    if settings.web_search == "duckduckgo":
        # ddgs 没有类型标注，pyright 会把它的类型当成未知。
        from pydantic_ai.common_tools.duckduckgo import (
            duckduckgo_search_tool,  # pyright: ignore[reportUnknownVariableType]
        )

        return _with_sources(duckduckgo_search_tool(max_results=5))
    if settings.web_search == "tavily" and settings.web_search_api_key is not None:
        from pydantic_ai.common_tools.tavily import tavily_search_tool

        return _with_sources(
            tavily_search_tool(settings.web_search_api_key.get_secret_value(), max_results=5)
        )
    return None


async def probe_search(settings: Settings, query: str) -> list[tuple[str, str | None]] | None:
    """用配置好的引擎真搜一次，返回（网址，标题）列表；没开启联网搜索时返回 None。"""
    tool = search_tool(settings)
    if tool is None:
        return None
    search = cast("Callable[[str], Awaitable[ToolReturn]]", tool.function)
    return _links((await search(query)).return_value)


def build_capabilities(settings: Settings) -> list[AbstractCapability[Any]]:
    # 联网能力不用 deps，对任何 deps 类型都适用。
    capabilities: list[AbstractCapability[Any]] = []
    if (search := search_tool(settings)) is not None:
        capabilities.append(WebSearch(local=search))
    if settings.web_fetch:
        from pydantic_ai.common_tools.web_fetch import web_fetch_tool

        # 前端每轮会把工具输出带回来，网页正文取一部分就够讲题，别让一页吃掉整个上下文。
        capabilities.append(
            WebFetch(local=_with_sources(web_fetch_tool(max_content_length=20_000)))
        )
    return capabilities
