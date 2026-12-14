"""学习辅导 Agent。"""

import logging
from collections.abc import Callable

from pydantic_ai import Agent, DeferredToolRequests, ModelSettings, RunContext
from pydantic_ai.models import Model
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.models.test import TestModel
from pydantic_ai.providers.deepseek import DeepSeekProvider
from pydantic_ai.providers.openai import OpenAIProvider

from asktolearn.agents.context import TutorAgent, TutorDeps, describe_context
from asktolearn.agents.prompts import build_instructions
from asktolearn.agents.tools import register_tools
from asktolearn.agents.web import build_capabilities
from asktolearn.bank.embeddings import Embedder
from asktolearn.bank.store import BankStore
from asktolearn.config import OFFLINE_MODEL, Settings, ThinkingLevel
from asktolearn.services.learning import LearningStore, build_learning_instructions
from asktolearn.services.memory import MemoryStore
from asktolearn.services.notebook import NotebookStore
from asktolearn.services.plan import PlanStore, build_plan_instructions, today_of
from asktolearn.services.survey import SurveyStore, build_survey_instructions

logger = logging.getLogger(__name__)

MEMORY_HEADING = "你记得的关于这个学生的事（来自以前的会话）："
MEMORY_FOOTNOTE = (
    "（这些是以前记下的，可能已经过时；和学生现在的说法冲突时，以学生现在的说法为准。）"
)

# 记忆只是提示：条数和字数都设上限，免得挤掉题目本身，也拖慢出第一个字。
MAX_MEMORY_NOTES = 20
MAX_MEMORY_CHARS = 1000

OFFLINE_REPLY = "（离线测试模型）这是一条固定回复，用于在不连接真实模型时调试界面。"


def build_model(settings: Settings) -> Model | str:
    if settings.llm_model == OFFLINE_MODEL:
        # 不调用任何工具：这个模型只用来调试界面，随机出题、弹窗会让界面乱掉。
        return TestModel(custom_output_text=OFFLINE_REPLY, call_tools=[])
    api_key = settings.llm_api_key.get_secret_value() if settings.llm_api_key else None
    if settings.llm_provider == "deepseek":
        provider = DeepSeekProvider(base_url=settings.llm_base_url, api_key=api_key)
        return OpenAIChatModel(settings.llm_model, provider=provider)
    if settings.llm_base_url:
        provider = OpenAIProvider(base_url=settings.llm_base_url, api_key=api_key)
        return OpenAIChatModel(settings.llm_model, provider=provider)
    return settings.llm_model


def build_model_settings(
    settings: Settings,
    session_id: str | None = None,
    thinking: ThinkingLevel | None = None,
) -> ModelSettings | None:
    """`session_id` 是对话 id，只在配置了 llm_session_header 时作为请求头发出。

    `thinking` 是前端为某一次提问选的思考强度，不传就用配置里的默认值。
    运行时传入的 model_settings 会整体替换 Agent 上的同名项，所以请求头在这里一次算全。
    """
    level = thinking if thinking is not None else settings.llm_thinking
    model_settings = ModelSettings()
    if level == "off":
        model_settings["thinking"] = False
    elif level is not None:
        model_settings["thinking"] = level

    headers: dict[str, str] = {}
    if settings.llm_user_agent:
        headers["User-Agent"] = settings.llm_user_agent
    if settings.llm_session_header and session_id:
        headers[settings.llm_session_header] = session_id
    if headers:
        model_settings["extra_headers"] = headers
    return model_settings or None


def build_memory_instructions(store: MemoryStore) -> str | None:
    """把最新的记忆拼成一小段提示；没有记忆时返回 None，提示词里不多一个字。

    条数或字数额度用完后就不再往下取：新的记忆通常比旧的更贴近学生现在的状态。
    """
    lines: list[str] = []
    used = 0
    for note in reversed(store.active_notes()):
        if len(lines) >= MAX_MEMORY_NOTES or used + len(note.text) > MAX_MEMORY_CHARS:
            break
        used += len(note.text)
        lines.append(f"- [#{note.id}] {note.text}")
    if not lines:
        return None
    lines.reverse()
    return "\n".join((MEMORY_HEADING, *lines, MEMORY_FOOTNOTE))


def _degrading(
    build: Callable[[RunContext[TutorDeps]], str | None], what: str
) -> Callable[[RunContext[TutorDeps]], str | None]:
    """每次请求都重新读一遍，刚记下的事下一次回答就能用上；读不出来（文件被占用、磁盘满）就不带，
    不该让提问本身失败。"""

    def instructions(ctx: RunContext[TutorDeps]) -> str | None:
        try:
            return build(ctx)
        except Exception:
            logger.warning("读取%s失败，这次回答不带%s", what, what, exc_info=True)
            return None

    return instructions


def _context_instruction(ctx: RunContext[TutorDeps]) -> str | None:
    return describe_context(ctx.deps)


def build_tutor_agent(
    settings: Settings,
    memory: MemoryStore | None = None,
    learning: LearningStore | None = None,
    plan: PlanStore | None = None,
    survey: SurveyStore | None = None,
    bank: BankStore | None = None,
    embedder: Embedder | None = None,
    notebook: NotebookStore | None = None,
) -> TutorAgent:
    """`memory` 为 None（记忆没开启）时不注入记忆，也不注册 remember、forget 和 set_profile。

    `learning` 给了才有画像和掌握度的提示，以及 set_profile 和 ask_student 的 profile_key；
    `plan` 给了才有学习计划的提示和 set_plan / get_plan / update_plan_item；
    `survey` 给了才有学生自评的提示；
    `bank` 给了才有真题工具和真题提示，库还没导入时工具自己说一句；
    `embedder` 给了才有按语义找题的 semantic_search。
    """
    capabilities = build_capabilities(settings)
    # 静态的在前，每次请求都变的（记忆、学习情况、自评、计划、环境）在后。
    instructions: list[str | Callable[..., str | None]] = [
        build_instructions(
            web=bool(capabilities),
            vision=settings.llm_vision,
            memory=memory is not None,
            learning=learning is not None,
            bank=bank is not None,
            semantic_search=bank is not None and embedder is not None,
        )
    ]
    if memory is not None:
        instructions.append(_degrading(lambda _: build_memory_instructions(memory), "记忆"))
    if learning is not None:
        instructions.append(_degrading(lambda _: build_learning_instructions(learning), "学习情况"))
    if survey is not None:
        instructions.append(_degrading(lambda _: build_survey_instructions(survey), "学生自评"))
    if plan is not None:
        instructions.append(
            _degrading(
                lambda ctx: build_plan_instructions(
                    plan, today_of(ctx.deps.local_time if ctx.deps else None)
                ),
                "学习计划",
            )
        )
    instructions.append(_context_instruction)
    # 模型标识可能依赖启动后才有的环境变量，推迟到第一次请求时再校验。
    agent: TutorAgent = Agent(
        build_model(settings),
        instructions=instructions,
        model_settings=build_model_settings(settings),
        deps_type=TutorDeps,
        output_type=[str, DeferredToolRequests],
        capabilities=capabilities,
        defer_model_check=True,
    )
    register_tools(
        agent,
        vision=settings.llm_vision,
        memory=memory,
        learning=learning,
        notebook=notebook,
        plan=plan,
        bank=bank,
        embedder=embedder,
        embedding_query_instruction=settings.embedding_query_instruction,
    )
    return agent
