"""调查问卷接口：基本情况（静态）与各科自评（模型生成，失败回退静态大纲）。

和 `/memory` 一样走访问令牌，记忆没开启时返回 501。读写路由是同步函数：SQLite 等锁不堵
事件循环；只有 `POST /survey/sections` 是异步的，它要等模型出题。
"""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from asktolearn.api.auth import require_access_token
from asktolearn.api.deps import get_services
from asktolearn.config import OFFLINE_MODEL
from asktolearn.runtime import Services
from asktolearn.services import survey_catalog
from asktolearn.services.learning import LearningStore
from asktolearn.services.llm import quick_model_settings, session_id_for
from asktolearn.services.survey import (
    BASICS_SECTION_ID,
    Question,
    Section,
    SurveyStore,
    basics_section,
    normalize_answer,
    profile_value,
    static_section,
    survey_status,
)
from asktolearn.services.survey_generation import generate_section

router = APIRouter(prefix="/survey", dependencies=[Depends(require_access_token)])


class SectionView(BaseModel):
    id: str
    title: str
    kind: str
    subject: str | None
    source: str
    questions: list[Question]


class SurveyView(BaseModel):
    status: str
    updated_at: str | None
    sections: list[SectionView]
    answers: dict[str, Any]


class SectionRequest(BaseModel):
    subject: str
    regenerate: bool = False


class SectionResponse(BaseModel):
    section: SectionView


class AnswersPayload(BaseModel):
    answers: dict[str, Any] = Field(default_factory=dict)


def _store(services: Services) -> SurveyStore:
    if services.survey is None:
        raise HTTPException(status.HTTP_501_NOT_IMPLEMENTED, "后端没有开启记忆功能")
    return services.survey


def _view(section: Section) -> SectionView:
    return SectionView(
        id=section.id,
        title=section.title,
        kind=section.kind,
        subject=section.subject,
        source=section.source,
        questions=list(section.questions),
    )


def _all_questions(store: SurveyStore) -> dict[str, Question]:
    """基本情况和已生成的分科细问合起来；答案的 qid 必须在这里面。"""
    sections = [basics_section(), *store.sections()]
    return {question.id: question for section in sections for question in section.questions}


def _survey(store: SurveyStore) -> SurveyView:
    answers = store.answers()
    return SurveyView(
        status=survey_status(answers),
        updated_at=store.answered_at(),
        sections=[_view(section) for section in (basics_section(), *store.sections())],
        answers=answers,
    )


def _sync_profile(
    learning: LearningStore | None, questions: dict[str, Question], values: dict[str, Any]
) -> None:
    if learning is None:
        return
    for qid, value in values.items():
        question = questions[qid]
        if question.profile_key is None:
            continue
        text = profile_value(question, value)
        if text is None:
            learning.clear_profile(question.profile_key)
        else:
            learning.set_profile(question.profile_key, text)


@router.get("")
def get_survey(services: Annotated[Services, Depends(get_services)]) -> SurveyView:
    return _survey(_store(services))


@router.post("/sections")
async def create_section(
    body: SectionRequest, services: Annotated[Services, Depends(get_services)]
) -> SectionResponse:
    store = _store(services)
    if body.subject not in survey_catalog.SUBJECTS:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            f"只支持这些科目：{'、'.join(survey_catalog.SUBJECTS)}",
        )
    prefix = survey_catalog.SPECS[body.subject][2]
    existing = store.section(prefix)
    if existing is not None and not body.regenerate:
        return SectionResponse(section=_view(existing))
    section = None
    # 离线测试模型没有真实模型可问，直接用静态大纲，别让它随机编题。
    if services.settings.llm_model != OFFLINE_MODEL:
        section = await generate_section(
            services.tutor_agent.model,
            body.subject,
            model_settings=quick_model_settings(
                services.settings, session_id_for(f"survey-{prefix}")
            ),
        )
    return SectionResponse(
        section=_view(store.save_section(section or static_section(body.subject)))
    )


@router.put("/answers")
def put_answers(
    body: AnswersPayload, services: Annotated[Services, Depends(get_services)]
) -> SurveyView:
    store = _store(services)
    questions = _all_questions(store)
    # 先全部校验再写：有一题不合格就整批拒掉，不留半份答案。
    values: dict[str, Any] = {}
    for qid, value in body.answers.items():
        question = questions.get(qid)
        if question is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"没有这道题：{qid}")
        try:
            values[qid] = normalize_answer(question, value)
        except ValueError as error:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from error
    store.set_answers(values)
    _sync_profile(services.learning, questions, values)
    return _survey(store)


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
def clear_survey(services: Annotated[Services, Depends(get_services)]) -> None:
    _store(services).clear()


@router.delete("/sections/{section_id}", status_code=status.HTTP_204_NO_CONTENT)
def clear_section_answers(
    section_id: str, services: Annotated[Services, Depends(get_services)]
) -> None:
    store = _store(services)
    if section_id == BASICS_SECTION_ID:
        store.delete_answers([question.id for question in basics_section().questions])
        return
    section = store.section(section_id)
    if section is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "没有这一节")
    store.delete_answers([question.id for question in section.questions])
