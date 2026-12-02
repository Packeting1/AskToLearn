"""会话学科分类：把一条提问归到四科之一，给前端分组的会话用。

历史会话在前端 IndexedDB 里，后端不存；前端发完第一条问题后把问题文字（可带一小截标题）
POST 过来，拿回科目和考点标签。这个调用是后台的：模型不可用也返回 200（启发式结果），
所以前端不用为它写失败分支，也不该让分类拖慢提问。
"""

import hashlib
from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field, field_validator

from asktolearn.api.auth import require_access_token
from asktolearn.api.deps import get_services
from asktolearn.config import OFFLINE_MODEL
from asktolearn.runtime import Services
from asktolearn.services.conversation_topics import Classification, classify, heuristic
from asktolearn.services.llm import quick_model_settings, session_id_for

router = APIRouter(dependencies=[Depends(require_access_token)])

MAX_TEXT_CHARS = 2000
MAX_TITLE_CHARS = 80


class ClassifyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str = Field(min_length=1, max_length=MAX_TEXT_CHARS)
    title: str | None = Field(default=None, max_length=MAX_TITLE_CHARS)

    @field_validator("text")
    @classmethod
    def _strip_text(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("问题不能为空")
        return stripped

    @field_validator("title")
    @classmethod
    def _strip_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip() or None


@router.post("/classify")
async def classify_conversation(
    body: ClassifyRequest, services: Annotated[Services, Depends(get_services)]
) -> Classification:
    settings = services.settings
    # 离线调试模型不参与分类：它只会编一段固定文字，启发式反而更准，也省一次调用。
    if settings.llm_model == OFFLINE_MODEL:
        return heuristic(f"{body.title}\n{body.text}" if body.title else body.text)
    # 会话头要稳定但又不把用户的问题原样发给网关，所以只用文本的摘要。
    digest = hashlib.sha256(body.text.encode("utf-8")).hexdigest()[:16]
    return await classify(
        services.tutor_agent.model,
        body.text,
        title=body.title,
        model_settings=quick_model_settings(settings, session_id_for(f"classify:{digest}")),
    )
