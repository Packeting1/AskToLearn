"""回答之后的追问建议：前端在回答结束后后台问一次，拿到几条可点的问句。

不落库、不进历史：猜错了下次就换一批。模型超时或出错返回 503，前端静默不显示。
"""

import logging
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field

from asktolearn.api.auth import require_access_token
from asktolearn.api.deps import get_services
from asktolearn.runtime import Services
from asktolearn.services import suggest
from asktolearn.services.llm import quick_model_settings, run_once, session_id_for

logger = logging.getLogger(__name__)

router = APIRouter(dependencies=[Depends(require_access_token)])

SUGGEST_TIMEOUT = 10.0


class SuggestMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: Literal["user", "assistant"]
    text: str = Field(min_length=1, max_length=suggest.MAX_MESSAGE_CHARS)


class SuggestRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # 只用来派生网关的会话头，不落库。
    conversation_id: str = Field(min_length=1, max_length=100)
    messages: list[SuggestMessage] = Field(min_length=1, max_length=suggest.MAX_MESSAGES)


class SuggestOut(BaseModel):
    questions: list[str]


@router.post("/suggest")
async def suggested_questions(
    body: SuggestRequest,
    services: Annotated[Services, Depends(get_services)],
) -> SuggestOut:
    """按最近的对话和画像猜几个接下来可能问的问题；失败就 503。"""
    prompt = suggest.build_prompt(
        [(message.role, message.text) for message in body.messages],
        services.learning,
    )
    settings = services.settings
    try:
        result = await run_once(
            services.tutor_agent.model,
            instructions=suggest.SUGGEST_INSTRUCTIONS,
            prompt=prompt,
            output_type=suggest.Suggestions,
            model_settings=quick_model_settings(
                settings, session_id_for(f"{body.conversation_id}:suggest")
            ),
            max_wait=SUGGEST_TIMEOUT,
        )
    except Exception as error:  # 建议只是顺手给，别让前端弹错
        logger.warning("追问建议生成失败：%s", error)
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "这次没想出建议问题") from error
    return SuggestOut(questions=suggest.clean(result.questions))
