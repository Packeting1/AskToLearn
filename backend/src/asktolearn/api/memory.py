"""记忆接口：查看、添加、修改、删除模型能跨会话记住的事。

和 `/chat` 用同一个访问令牌：记忆里有学生的学习情况，别的程序不该能读。
记忆没开启时返回 501，和 `/stt`、`/tts` 未配置时的行为一致。
路由都是同步函数：FastAPI 会放进线程池跑，SQLite 等锁时不会卡住事件循环。
"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from asktolearn.api.auth import require_access_token
from asktolearn.api.deps import get_services
from asktolearn.runtime import Services
from asktolearn.services.memory import MAX_NOTE_CHARS, MemoryStore, Note, NoteKind

router = APIRouter(prefix="/memory", dependencies=[Depends(require_access_token)])


class MemoryView(BaseModel):
    notes: list[Note]


class NotePayload(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_NOTE_CHARS)
    kind: NoteKind | None = None  # 新增时缺省为 other，修改时缺省为不变


def _get_memory(services: Annotated[Services, Depends(get_services)]) -> MemoryStore:
    if services.memory is None:
        raise HTTPException(status.HTTP_501_NOT_IMPLEMENTED, "后端没有开启记忆功能")
    return services.memory


@router.get("")
def list_notes(memory: Annotated[MemoryStore, Depends(_get_memory)]) -> MemoryView:
    return MemoryView(notes=memory.list_notes())


@router.post("")
def add_note(body: NotePayload, memory: Annotated[MemoryStore, Depends(_get_memory)]) -> Note:
    try:
        return memory.add_note(body.text, body.kind or "other")
    except ValueError as error:  # 去掉空白后是空的，或者太长
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from error


@router.patch("/{note_id}")
def update_note(
    note_id: int, body: NotePayload, memory: Annotated[MemoryStore, Depends(_get_memory)]
) -> Note:
    try:
        note = memory.update_note(note_id, body.text, body.kind)
    except ValueError as error:  # 去掉空白后是空的，或者和别的笔记重复
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from error
    if note is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这条记忆")
    return note


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
def clear_notes(memory: Annotated[MemoryStore, Depends(_get_memory)]) -> None:
    memory.clear()


@router.delete("/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_note(note_id: int, memory: Annotated[MemoryStore, Depends(_get_memory)]) -> None:
    if not memory.delete_note(note_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这条记忆")
