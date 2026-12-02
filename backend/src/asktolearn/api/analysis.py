"""学习分析接口：读最近一份、让模型写一份新的。

分析不写进之后的提示词，所以这里只存最近几份给学生看（见 `services/analysis.py`）。
两次生成至少隔 `ANALYSIS_MIN_INTERVAL` 秒：一次几十秒、还占模型额度。
"""

import logging
import sqlite3
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel

from asktolearn.api.auth import require_access_token
from asktolearn.api.deps import get_services
from asktolearn.runtime import Services
from asktolearn.services.analysis import (
    AnalysisFailed,
    AnalysisRecord,
    AnalysisStore,
    build_analysis_input,
    write_analysis,
)
from asktolearn.services.llm import quick_model_settings, session_id_for

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/learning", dependencies=[Depends(require_access_token)])

ANALYSIS_MIN_INTERVAL = 30.0
# 学习分析只读这一个学生，用固定的会话头，不跟任何对话共用。
ANALYSIS_SESSION = "learning-analysis"


class AnalysisView(BaseModel):
    analysis: AnalysisRecord | None


def _store(services: Services) -> AnalysisStore:
    if services.analysis is None:
        raise HTTPException(status.HTTP_501_NOT_IMPLEMENTED, "后端没有开启记忆功能")
    return services.analysis


@router.get("/analysis")
def get_analysis(services: Annotated[Services, Depends(get_services)]) -> AnalysisView:
    try:
        return AnalysisView(analysis=_store(services).latest())
    except (sqlite3.Error, OSError):
        # 读不到旧分析就当还没有，不让学生看到一个空白页的 500。
        logger.warning("读学习分析失败", exc_info=True)
        return AnalysisView(analysis=None)


@router.post("/analysis")
async def create_analysis(
    request: Request, services: Annotated[Services, Depends(get_services)]
) -> AnalysisView:
    store = _store(services)
    learning, memory, survey = services.learning, services.memory, services.survey
    if learning is None or memory is None or survey is None:
        raise HTTPException(status.HTTP_501_NOT_IMPLEMENTED, "后端没有开启记忆功能")
    try:
        prompt = build_analysis_input(learning, memory, survey)
    except (sqlite3.Error, OSError) as error:
        logger.warning("拼学习分析的输入失败", exc_info=True)
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "读不到学习数据，稍后再试"
        ) from error
    if prompt is None:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "还没有足够的数据：先做几道题，或填一下调查问卷"
        )
    if not request.app.state.analysis_limiter.allow():
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "刚生成过分析，稍后再试")
    settings = services.settings
    try:
        text = await write_analysis(
            services.tutor_agent.model,
            prompt,
            quick_model_settings(settings, session_id_for(ANALYSIS_SESSION)),
        )
    except AnalysisFailed as error:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(error)) from error
    try:
        return AnalysisView(analysis=store.add(text))
    except (sqlite3.Error, OSError) as error:
        logger.warning("保存学习分析失败", exc_info=True)
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "分析写好了，但没能存下来"
        ) from error
