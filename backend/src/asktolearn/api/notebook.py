"""笔记本接口。和 `/memory` 一样走访问令牌，记忆没开启时返回 501。"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, Field

from asktolearn.api.auth import require_access_token
from asktolearn.api.deps import get_services
from asktolearn.runtime import Services
from asktolearn.services.notebook import (
    DEFAULT_LIMIT,
    MAX_LIMIT,
    MAX_NOTE_CHARS,
    MAX_TEXT_CHARS,
    MAX_TITLE_CHARS,
    Bookmark,
    NotebookFull,
    NotebookStore,
)

router = APIRouter(prefix="/notebook", dependencies=[Depends(require_access_token)])


class Source(BaseModel):
    conversation_id: str = Field(min_length=1, max_length=200)
    message_id: str | None = Field(default=None, max_length=200)
    title: str = Field(default="", max_length=MAX_TITLE_CHARS)


class Item(BaseModel):
    id: int
    text: str
    note: str
    source: Source | None
    created_at: str


class NewItem(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TEXT_CHARS)
    note: str = Field(default="", max_length=MAX_NOTE_CHARS)
    source: Source | None = None


class NotePatch(BaseModel):
    note: str = Field(max_length=MAX_NOTE_CHARS)


class ItemList(BaseModel):
    items: list[Item]
    # 下面两个是分页后才有的字段：老客户端只读 `items`，照旧能用。
    total: int
    has_more: bool


def _get_notebook(services: Annotated[Services, Depends(get_services)]) -> NotebookStore:
    if services.notebook is None:
        raise HTTPException(status.HTTP_501_NOT_IMPLEMENTED, "后端没有开启记忆功能")
    return services.notebook


Notebook = Annotated[NotebookStore, Depends(_get_notebook)]


def _item(bookmark: Bookmark) -> Item:
    source = (
        Source(
            conversation_id=bookmark.conversation_id,
            message_id=bookmark.message_id,
            title=bookmark.title,
        )
        if bookmark.conversation_id is not None
        else None
    )
    return Item(
        id=bookmark.id,
        text=bookmark.text,
        note=bookmark.note,
        source=source,
        created_at=bookmark.created_at,
    )


@router.get("")
def list_items(
    notebook: Notebook,
    q: str = "",
    limit: Annotated[int, Query(ge=1, le=MAX_LIMIT)] = DEFAULT_LIMIT,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> ItemList:
    items, total = notebook.search(q, limit=limit, offset=offset)
    return ItemList(
        items=[_item(b) for b in items],
        total=total,
        has_more=offset + len(items) < total,
    )


@router.post("")
def add_item(body: NewItem, notebook: Notebook, response: Response) -> Item:
    source = body.source
    try:
        bookmark, created = notebook.add(
            body.text,
            body.note,
            conversation_id=source.conversation_id if source else None,
            message_id=source.message_id if source else None,
            title=source.title if source else "",
        )
    except NotebookFull as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "笔记本满了，先删一些") from error
    if created:
        response.status_code = status.HTTP_201_CREATED
    return _item(bookmark)


@router.patch("/{item_id}")
def set_note(item_id: int, body: NotePatch, notebook: Notebook) -> Item:
    bookmark = notebook.set_note(item_id, body.note)
    if bookmark is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这一条")
    return _item(bookmark)


@router.delete("/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_item(item_id: int, notebook: Notebook) -> None:
    if not notebook.delete(item_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这一条")


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
def clear_items(notebook: Notebook) -> None:
    notebook.clear()
