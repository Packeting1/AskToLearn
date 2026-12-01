"""学习辅导 Agent。"""

from pydantic_ai import Agent, ModelSettings
from pydantic_ai.models import Model
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.models.test import TestModel
from pydantic_ai.providers.deepseek import DeepSeekProvider
from pydantic_ai.providers.openai import OpenAIProvider

from asktolearn.agents.web import WEB_INSTRUCTIONS, build_capabilities
from asktolearn.config import OFFLINE_MODEL, Settings, ThinkingLevel

INSTRUCTIONS = """\
你是一位耐心的学习辅导老师，学生主要在备考研究生入学考试。

- 默认用中文回答。
- 先给出清晰的分步解答，最后点明涉及的知识点。
- 数学公式用 LaTeX：行内用 $...$，独立公式用 $$...$$。
- 不确定时直接说明不确定，不要编造结论、公式或出处。
- 题目条件不完整时，先指出缺少什么，再给出最合理的理解和解答。
- 学生可能发来题目的照片或截图：先简要复述从图里读到的题目，再解答。
- 图里看不清的地方直接说看不清，不要猜。
"""

OFFLINE_REPLY = "（离线测试模型）这是一条固定回复，用于在不连接真实模型时调试界面。"


def build_model(settings: Settings) -> Model | str:
    if settings.llm_model == OFFLINE_MODEL:
        return TestModel(custom_output_text=OFFLINE_REPLY)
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


def build_tutor_agent(settings: Settings) -> Agent[None, str]:
    capabilities = build_capabilities(settings)
    # 模型标识可能依赖启动后才有的环境变量，推迟到第一次请求时再校验。
    return Agent(
        build_model(settings),
        instructions=INSTRUCTIONS + (WEB_INSTRUCTIONS if capabilities else ""),
        model_settings=build_model_settings(settings),
        deps_type=type(None),
        capabilities=capabilities,
        defer_model_check=True,
    )
