"""学生主动开始的复习，模型调用期间不持有数据库连接。"""

import json
from typing import Annotated, TypeVar

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from asktolearn.agents.prompts import DRILL_QUESTION, DRILL_REPORT, DRILL_TRANSFER
from asktolearn.api.auth import require_access_token
from asktolearn.api.deps import get_services
from asktolearn.config import OFFLINE_MODEL
from asktolearn.runtime import Services
from asktolearn.services.concepts import concept_names
from asktolearn.services.drills import (
    Answer,
    Drill,
    Exercise,
    Feedback,
    Report,
    Round,
    Start,
    Transfer,
    demo_exercise,
)
from asktolearn.services.learning import LearningStore
from asktolearn.services.llm import quick_model_settings, run_once, session_id_for

router = APIRouter(prefix="/learning/drills", dependencies=[Depends(require_access_token)])
Runtime = Annotated[Services, Depends(get_services)]
Output = TypeVar("Output", bound=BaseModel)


class Reflection(BaseModel):
    reasoning: str = Field(max_length=600)


def store(services: Services) -> LearningStore:
    if not services.learning:
        raise HTTPException(501, "请先启用学习记录")
    return services.learning


def load(services: Services, drill_id: str) -> Drill:
    rows = store(services).drill_states(drill_id)
    if not rows:
        raise HTTPException(404, "这次短练已移除")
    return Drill.model_validate_json(rows[0])


def save(services: Services, drill: Drill) -> dict[str, object]:
    if not store(services).save_drill(drill):
        return load(services, drill.id).visible()
    return drill.visible()


async def generate(
    services: Services, instructions: str, evidence: str, model: type[Output]
) -> Output:
    if services.settings.llm_model == OFFLINE_MODEL:
        raise HTTPException(409, "当前为离线模型。可试用示例短练，连接 AI 后可按考点或摘录出题。")
    try:
        return await run_once(
            services.tutor_agent.model,
            instructions=instructions,
            prompt=evidence,
            model_settings=quick_model_settings(services.settings, session_id_for("drill")),
            output_type=model,
            max_wait=60.0,
        )
    except Exception as error:
        raise HTTPException(503, "AI 暂时没有生成有效内容，请重试") from error


@router.get("/focus")
def focus(services: Runtime) -> dict[str, object]:
    pending, completed = store(services).drill_focus()
    resume = None
    seen: set[str] = set()
    if pending:
        drill = Drill.model_validate_json(pending)
        if not drill.demo:
            seen.add(concept_names(drill.topic)[0])
        resume = dict(
            id=drill.id,
            topic=drill.topic,
            demo=drill.demo,
            number=len(drill.rounds),
            reflect=bool(drill.rounds[-1].attempt),
        )
    # 同一考点只看最近一份报告，已在迁移题独立答对时不再提醒。只返回摘要。
    retry: list[dict[str, str]] = []
    for state in completed:
        drill = Drill.model_validate_json(state)
        name = concept_names(drill.topic)[0]
        if name in seen:
            continue
        seen.add(name)
        for item in reversed(drill.rounds):
            attempt = item.attempt
            if not attempt:
                continue
            correct = attempt.choice == item.exercise.answer
            if correct and not attempt.supported:
                break
            if not correct and attempt.confidence == "sure":
                retry.append(dict(topic=drill.topic, reason="有把握却答错"))
                break
            if correct and attempt.confidence in ("guess", "unsure"):
                retry.append(
                    dict(
                        topic=drill.topic,
                        reason="猜对了" if attempt.confidence == "guess" else "答对但没把握",
                    )
                )
                break
    retry.sort(key=lambda item: item["reason"] != "有把握却答错")
    return {"resume": resume, "retry": retry[:3]}


@router.get("")
def recent(
    services: Runtime, offset: Annotated[int, Query(ge=0)] = 0, first: str | None = None
) -> dict[str, object]:
    states = store(services).drill_states(offset=offset, first=first)
    items = [Drill.model_validate_json(row).visible() for row in states[:20]]
    return {
        "items": items,
        "has_more": len(states) > 20,
        "offline": services.settings.llm_model == OFFLINE_MODEL,
    }


def first_input(learning: LearningStore, body: Start) -> str:
    data: dict[str, object] = {"topic": body.topic, "excerpt": body.excerpt, "source": body.source}
    if body.topic and not body.excerpt:
        records, _ = learning.answers(concept=body.topic, limit=4)
        # 只带原始作答证据，避免把上次模型的推断当成学生事实。
        previous: dict[str, Drill] = {}
        for record in records:
            if record.id.startswith("drill-"):
                drill_id = record.id.split("-")[1]
                if (
                    drill_id
                    and drill_id not in previous
                    and (rows := learning.drill_states(drill_id))
                ):
                    previous[drill_id] = Drill.model_validate_json(rows[0])
        data["practice"] = [
            {
                "question": item.exercise.question,
                "hint_level": item.attempt.level,
                "changes": item.attempt.changes,
                "confidence": item.attempt.confidence,
                "reasoning": item.reasoning,
                "correct": item.attempt.choice == item.exercise.answer,
            }
            for drill in previous.values()
            for item in drill.rounds
            if item.attempt
        ]
        data["recent"] = [
            dict(
                correct=r.correct,
                elapsed_ms=r.elapsed_ms,
                question=(r.question or "")[:400],
                choice=r.choice,
                options=[option[:150] for option in (r.options or [])[:8]],
            )
            for r in records
        ]
    return json.dumps(data, ensure_ascii=False)


@router.post("")
async def start(body: Start, services: Runtime) -> dict[str, object]:
    learning = store(services)
    if body.demo:
        quiz = demo_exercise()
        body = Start(demo=True, source="离线示例")
    else:
        body.topic = body.topic.strip()
        body.excerpt = body.excerpt.strip()
        if not body.topic and not body.excerpt:
            raise HTTPException(422, "请填写考点或选择一段摘录")
        prompt = await run_in_threadpool(first_input, learning, body)
        quiz = await generate(services, DRILL_QUESTION, prompt, Exercise)
    topic = body.topic or quiz.concept
    drill = Drill(
        topic=topic,
        source=body.source,
        excerpt=body.excerpt,
        demo=body.demo,
        rounds=[Round(exercise=quiz.shuffled(topic))],
    )
    return await run_in_threadpool(save, services, drill)


@router.post("/{drill_id}/{number}/answer")
def answer(drill_id: str, number: int, body: Answer, services: Runtime) -> dict[str, object]:
    drill = load(services, drill_id)
    current = drill.rounds[-1]
    if number != len(drill.rounds) or current.attempt:
        return drill.visible()
    if body.choice >= len(current.exercise.options):
        raise HTTPException(422, "选项不存在")
    current.attempt = body
    drill.version += 1
    return save(services, drill)


@router.post("/{drill_id}/{number}/reflect")
async def reflect(
    drill_id: str, number: int, body: Reflection, services: Runtime
) -> dict[str, object]:
    drill = await run_in_threadpool(load, services, drill_id)
    current = drill.rounds[-1]
    if number != len(drill.rounds) or current.feedback:
        return drill.visible()
    if not current.attempt:
        raise HTTPException(409, "请先作答")
    reason = body.reasoning.strip()
    prompt = drill.evidence(reason)
    response: Feedback
    if number == 1:
        if drill.demo:
            response = Transfer(
                pattern="证据不足",
                feedback="比较两个人数时，先确定作为基数的那一个。",
                exercise=demo_exercise(True),
            )
        else:
            response = await generate(services, DRILL_TRANSFER, prompt, Transfer)
        if response.exercise.question.strip() == current.exercise.question.strip():
            raise HTTPException(503, "新题和原题重复，请重试")
        drill.rounds.append(Round(exercise=response.exercise.shuffled(drill.topic)))
    else:
        if drill.demo:
            response = Report(
                pattern="证据不足",
                feedback="第二题的两次涨跌使用了不同的基数。",
                next_step="试算先涨价 10% 再降价 10%，并标出每一步的基数。",
            )
        else:
            response = await generate(services, DRILL_REPORT, prompt, Report)
        drill.next_step = response.next_step
        drill.excerpt = ""
    current.reasoning = reason
    current.feedback = Feedback(
        pattern=response.pattern if reason else "证据不足", feedback=response.feedback
    )
    drill.version += 1
    return await run_in_threadpool(save, services, drill)


@router.post("/{drill_id}/{number}/finish")
def finish(drill_id: str, number: int, body: Reflection, services: Runtime) -> dict[str, object]:
    """学生明确选择自行核对解析。模型不可用时也能结束本次练习。"""
    drill = load(services, drill_id)
    current = drill.rounds[-1]
    if number != len(drill.rounds) or current.feedback:
        return drill.visible()
    if not current.attempt:
        raise HTTPException(409, "请先作答")
    current.reasoning = body.reasoning.strip()
    current.feedback = Feedback(
        pattern="证据不足", feedback="自主复盘 · 对照解析，检查自己的关键一步。"
    )
    drill.self_review = True
    drill.next_step = "合上解析，重新写出这道题的关键条件，再独立推导一次。"
    drill.excerpt = ""
    drill.version += 1
    return save(services, drill)


@router.delete("/{drill_id}")
def remove(drill_id: str, services: Runtime) -> Response:
    store(services).delete_drill(drill_id)
    return Response(status_code=204)
