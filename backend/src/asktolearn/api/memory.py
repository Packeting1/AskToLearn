"""记忆接口：查看、添加、删除模型能跨会话记住的事。

和 `/chat` 用同一个访问令牌：记忆里有学生的学习情况，别的程序不该能读。
记忆没开启时返回 501，和 `/stt`、`/tts` 未配置时的行为一致。
"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from asktolearn.api.auth import require_access_token
from asktolearn.api.deps import get_services
from asktolearn.runtime import Services
from asktolearn.services.memory import MAX_NOTE_CHARS, MemoryStore, Note

router = APIRouter(prefix="/memory", dependencies=[Depends(require_access_token)])


class NoteView(BaseModel):
    id: int
    text: str
    created_at: str


class MemoryView(BaseModel):
    notes: list[NoteView]


class NotePayload(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_NOTE_CHARS)


def _get_memory(services: Annotated[Services, Depends(get_services)]) -> MemoryStore:
    if services.memory is None:
        raise HTTPException(status.HTTP_501_NOT_IMPLEMENTED, "后端没有开启记忆功能")
    return services.memory


def _view(note: Note) -> NoteView:
    return NoteView(id=note.id, text=note.text, created_at=note.created_at)


@router.get("")
async def list_notes(memory: Annotated[MemoryStore, Depends(_get_memory)]) -> MemoryView:
    return MemoryView(notes=[_view(note) for note in memory.list_notes()])


@router.post("")
async def add_note(
    body: NotePayload, memory: Annotated[MemoryStore, Depends(_get_memory)]
) -> NoteView:
    try:
        return _view(memory.add_note(body.text))
    except ValueError as error:  # 去掉空白后是空的，或者太长
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from error


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
async def clear_notes(memory: Annotated[MemoryStore, Depends(_get_memory)]) -> None:
    memory.clear()


@router.delete("/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_note(note_id: int, memory: Annotated[MemoryStore, Depends(_get_memory)]) -> None:
    if not memory.delete_note(note_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这条记忆")
