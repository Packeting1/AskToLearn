"""可热更新的服务集合，以及配置页保存的设置文件。

环境变量（.env）是基线。配置页保存时把可编辑的设置整份写入 `config_file`，
下次启动时覆盖基线；保存的同时用新设置重建 `Services`，请求处理中的旧对象不受影响。
"""

import contextlib
import json
import os
import tempfile
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
from pydantic import SecretStr, ValidationError

from asktolearn.agents.context import TutorAgent
from asktolearn.agents.tutor import build_tutor_agent
from asktolearn.bank.embeddings import Embedder, build_embedder
from asktolearn.bank.store import BankStore
from asktolearn.config import Settings
from asktolearn.services.analysis import AnalysisStore
from asktolearn.services.database import ScopedPath
from asktolearn.services.learning import LearningStore
from asktolearn.services.memory import MemoryStore
from asktolearn.services.notebook import NotebookStore
from asktolearn.services.plan import PlanStore
from asktolearn.services.speech import SpeechToText, TextToSpeech, build_stt, build_tts
from asktolearn.services.summaries import SummaryStore
from asktolearn.services.survey import SurveyStore

SECRET_FIELDS = (
    "llm_api_key",
    "stt_api_key",
    "tts_api_key",
    "web_search_api_key",
    "embedding_api_key",
)

# 配置页可以编辑的设置。监听地址、访问令牌、跨域来源、体积上限只能在启动前通过环境变量设置：
# 允许在运行中修改它们，一次误操作就可能把自己锁在外面或把服务暴露出去。
VALUE_FIELDS = (
    "llm_provider",
    "llm_model",
    "llm_base_url",
    "llm_thinking",
    "llm_user_agent",
    "llm_session_header",
    "llm_vision",
    "stt_base_url",
    "stt_model",
    "stt_language",
    "tts_base_url",
    "tts_model",
    "tts_voice",
    "tts_lang_code",
    "tts_speed",
    "tts_instruct",
    "tts_ref_audio",
    "tts_ref_text",
    "web_search",
    "web_fetch",
    "embedding_base_url",
    "embedding_model",
    "embedding_dimensions",
    "embedding_query_instruction",
    "compaction_enabled",
    "llm_context_tokens",
    "compaction_ratio",
    "compaction_timeout",
    # 长期记忆和学习记录（掌握度、错题本、笔记本、计划、问卷、学习分析）共用一个开关。
    # 记忆库路径 memory_path 故意不在这里：把它改成镜像层里的路径，重启一次笔记就全丢了。
    "memory_enabled",
    "memory_max_notes",
)
EDITABLE_FIELDS = (*VALUE_FIELDS, *SECRET_FIELDS)


class ConfigError(Exception):
    """配置无效或配置文件无法读写。消息可以直接展示给用户，不含密钥。"""


@dataclass(frozen=True)
class Services:
    settings: Settings
    tutor_agent: TutorAgent
    stt: SpeechToText | None
    tts: TextToSpeech | None
    # 记忆没开启时为 None：既不注入提示词，也没有 remember 工具。
    memory: MemoryStore | None = None
    # 掌握度与画像，和记忆同开关、同文件。
    learning: LearningStore | None = None
    # 笔记本和学习计划，同样和记忆同开关、同文件。
    notebook: NotebookStore | None = None
    plan: PlanStore | None = None
    # 调查问卷，同样和记忆同开关、同文件。
    survey: SurveyStore | None = None
    # 学习分析，同样和记忆同开关、同文件。
    analysis: AnalysisStore | None = None
    # 历年真题题库：独立文件，由导入命令建立；没导入时 `ready()` 是 False。
    bank: BankStore | None = None
    # 语义检索的嵌入服务；地址和模型没配全时为 None，检索退回关键词。
    embedder: Embedder | None = None
    # 压缩没开启时为 None。
    summaries: SummaryStore | None = None


def build_services(
    settings: Settings,
    client: httpx.AsyncClient,
    *,
    stt: SpeechToText | None = None,
    tts: TextToSpeech | None = None,
    memory: MemoryStore | None = None,
) -> Services:
    """`stt`、`tts`、`memory` 用于测试时替换；未传入时按配置创建。"""
    # 用户数据统一跟随账号库所在目录，避免单独改 memory_path 后落到不同卷或只读层。
    root = settings.users_path.parent if settings.users_path is not None else None
    if not settings.memory_enabled:  # 开关关着时，就算调用方给了 store 也不用
        memory = None
    elif memory is None and settings.memory_path is not None:
        memory = MemoryStore(
            ScopedPath(settings.memory_path, root), max_notes=settings.memory_max_notes
        )
    learning = notebook = plan = survey = analysis = None
    if memory is not None and settings.memory_path is not None:
        scoped = ScopedPath(settings.memory_path, root)
        learning = LearningStore(scoped)
        notebook = NotebookStore(scoped)
        plan = PlanStore(scoped)
        survey = SurveyStore(scoped)
        analysis = AnalysisStore(scoped)
    bank = None
    if settings.bank_path is not None and settings.bank_assets is not None:
        bank = BankStore(settings.bank_path, settings.bank_assets, settings.bank_report)
    embedder = build_embedder(settings, client)
    # 没导入题库时别把真题提示词和四个工具挂给模型：它们在每轮请求里都占 token，
    # 而模型照提示去搜只会拿到"还没有题库"。`/capabilities.bank` 用的是同一个判据。
    bank_ready = bank is not None and bank.ready()
    try:
        tutor_agent = build_tutor_agent(
            settings,
            memory=memory,
            learning=learning,
            notebook=notebook,
            plan=plan,
            survey=survey,
            bank=bank if bank_ready else None,
            embedder=embedder,
        )
    except Exception as error:  # 缺少密钥等问题在不同厂商的 provider 里是不同的异常类型
        raise ConfigError(f"模型配置无效：{error}") from error
    summaries = None
    if settings.compaction_enabled and settings.compaction_path is not None:
        root = settings.users_path.parent if settings.users_path is not None else None
        summaries = SummaryStore(ScopedPath(settings.compaction_path, root))
    return Services(
        settings=settings,
        tutor_agent=tutor_agent,
        stt=stt or build_stt(settings, client),
        tts=tts or build_tts(settings, client),
        memory=memory,
        learning=learning,
        notebook=notebook,
        plan=plan,
        survey=survey,
        analysis=analysis,
        bank=bank,
        embedder=embedder,
        summaries=summaries,
    )


def _describe(error: ValidationError) -> str:
    lines: list[str] = []
    for item in error.errors():
        message = item["msg"].removeprefix("Value error, ")
        lines.append(f"{item['loc'][0]}：{message}" if item["loc"] else message)
    return "\n".join(lines)


def with_overrides(settings: Settings, values: Mapping[str, Any]) -> Settings:
    """用 `values` 覆盖 `settings` 里的同名项，并重新校验。"""
    try:
        return Settings(**{**settings.model_dump(), **values})
    except ValidationError as error:
        raise ConfigError(_describe(error)) from error


def snapshot(settings: Settings) -> dict[str, Any]:
    """可编辑设置的当前值，密钥以明文返回（只用于写入配置文件）。"""
    values: dict[str, Any] = {}
    for name in EDITABLE_FIELDS:
        value = getattr(settings, name)
        values[name] = value.get_secret_value() if isinstance(value, SecretStr) else value
    return values


def load_overrides(path: Path | None) -> dict[str, Any]:
    if path is None or not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise ConfigError(f"无法读取配置文件 {path}：{error}") from error
    if not isinstance(data, dict):
        raise ConfigError(f"配置文件 {path} 的内容必须是一个 JSON 对象。")
    return {name: data[name] for name in EDITABLE_FIELDS if name in data}


def save_overrides(path: Path | None, settings: Settings) -> None:
    if path is None:
        raise ConfigError("没有配置保存位置（ASKTOLEARN_CONFIG_FILE 为空），无法保存。")
    content = json.dumps(snapshot(settings), ensure_ascii=False, indent=2) + "\n"
    temp_name: str | None = None
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        # 先写临时文件再替换，写到一半断电或报错也不会留下损坏的配置。
        with tempfile.NamedTemporaryFile(
            "w", encoding="utf-8", dir=path.parent, prefix=".config-", delete=False
        ) as handle:
            temp_name = handle.name
            handle.write(content)
        # 文件里有 API Key。在 Windows 上这只影响只读位，不会报错。
        os.chmod(temp_name, 0o600)
        os.replace(temp_name, path)
    except OSError as error:
        if temp_name is not None:
            with contextlib.suppress(OSError):
                os.unlink(temp_name)
        raise ConfigError(f"无法保存配置到 {path}：{error.strerror or error}") from error


def load_settings(base: Settings) -> Settings:
    """启动时把配置文件里的值叠加到环境变量设置上。"""
    overrides = load_overrides(base.config_file)
    return with_overrides(base, overrides) if overrides else base
