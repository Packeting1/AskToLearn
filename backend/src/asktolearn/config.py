"""应用配置。基线来自环境变量（前缀 ASKTOLEARN_）或 backend/.env，
配置页保存的值写入 `config_file`，启动时覆盖基线（见 asktolearn.runtime）。"""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# 仅用于离线开发 UI：不访问任何模型，返回固定文本。
OFFLINE_MODEL = "test"

# 思考强度：越深越准，但出第一个字越慢。"off" 表示关闭思考。
ThinkingLevel = Literal["off", "low", "high", "max"]
THINKING_LEVELS: tuple[ThinkingLevel, ...] = ("off", "low", "high", "max")

# Tauri WebView 在各平台上的页面来源，加上 `pnpm tauri dev` 使用的 Vite 地址。
_TAURI_ORIGINS = [
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
    "http://localhost:1420",
    "http://127.0.0.1:1420",
]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="ASKTOLEARN_", env_file=".env", extra="ignore")

    host: str = "127.0.0.1"
    port: int = 8000

    # 配置页（/admin）保存的设置。相对路径以启动目录为基准，和 .env 一样。
    config_file: Path | None = Path("data/config.json")

    # 设置了 llm_base_url 时，llm_model 是该 OpenAI 兼容接口上的模型名（如 DeepSeek、通义）。
    # 未设置时，llm_model 按 Pydantic AI 的模型标识解析（如 "openai:gpt-5"），
    # 密钥来自该厂商的标准环境变量。
    llm_model: str = OFFLINE_MODEL
    llm_base_url: str | None = None
    llm_api_key: SecretStr | None = None

    # OpenAI 兼容接口的方言。"deepseek" 用于 DeepSeek 系列模型（包括经 OpenCode 等网关访问）：
    # 思考内容在 reasoning_content 字段里，并且才能用 llm_thinking 控制思考强度。
    # llm_base_url 不设置时，"deepseek" 连接 DeepSeek 官方接口。
    llm_provider: Literal["openai", "deepseek"] = "openai"
    # 思考强度。不设置时使用模型默认值（DeepSeek V4 默认开启思考）。
    llm_thinking: ThinkingLevel | None = None
    # 部分网关只放行带自己标识的客户端，例如 OpenCode Go 要求自定义 User-Agent，
    # 并要求每个对话带一个稳定的 x-opencode-session。
    # 不设置则使用 SDK 默认的 User-Agent，不发送会话头。
    llm_user_agent: str | None = None
    # 设置后，每次请求把对话 id 放进这个名字的请求头（如 "x-opencode-session"）。
    llm_session_header: str | None = None

    # 模型是否支持图片输入。设为 false 时，带图片的提问会被明确拒绝。
    llm_vision: bool = True
    # 单次 /chat 请求体上限。图片以 data URI 随消息历史一起发送，历史越长体积越大。
    max_chat_request_bytes: int = 32 * 1024 * 1024

    # 长对话压缩（Compaction）：历史估算超过 llm_context_tokens * compaction_ratio 时，
    # 把较早的轮次交给模型总结成一段"前情提要"，只保留最近几轮（见 services/compaction.py）。
    # 默认关闭：摘要会丢掉早期的细节，要先用真实的长对话试过再打开。
    compaction_enabled: bool = False
    compaction_ratio: float = Field(default=0.6, gt=0, le=1)
    # 模型的上下文窗口。按实际模型填：估小了会在压缩前就超长报错，估大了压得太晚、太频繁。
    llm_context_tokens: int = Field(default=128_000, gt=0)
    # 摘要那一次模型调用最多等多少秒，超时就不压缩、照常回答。摘要发生在响应头之前，
    # 要小于反代的读超时（nginx 默认 60 秒）。
    compaction_timeout: float = Field(default=20.0, gt=0)
    # 每个对话的滚动摘要存在这个 SQLite 文件里，相对启动目录；容器里要放进挂载的卷。
    compaction_path: Path | None = Path("data/compaction.db")

    # 语音识别（STT）：OpenAI 兼容的 `{base_url}/audio/transcriptions`，
    # 如 mlx-audio 运行 Qwen3-ASR。base_url 和 model 都设置才启用。
    stt_base_url: str | None = None
    stt_model: str | None = None
    stt_api_key: SecretStr | None = None
    stt_language: str | None = None
    max_audio_bytes: int = 25 * 1024 * 1024

    # 语音合成（TTS）：OpenAI 兼容的 `{base_url}/audio/speech`，如 mlx-audio 运行 Qwen3-TTS。
    # 下面带“可选”的字段只有设置了才会发给服务端，避免严格校验参数的服务拒绝请求。
    tts_base_url: str | None = None
    tts_model: str | None = None
    tts_api_key: SecretStr | None = None
    tts_voice: str | None = None
    tts_lang_code: str | None = None
    tts_speed: float | None = None
    tts_instruct: str | None = None
    # 声音克隆（如 mlx-audio 的 fish-audio-drama-3）：这是**语音服务所在机器上**的参考音频路径，
    # 不是本机路径；ref_text 必须是这段音频里说的原话。
    tts_ref_audio: str | None = None
    tts_ref_text: str | None = None

    # 联网工具（Pydantic AI 的 WebSearch / WebFetch 能力）。模型自己支持联网时优先用模型的，
    # 否则用这里配置的本地搜索引擎和网页抓取。web_search 选 tavily 时 web_search_api_key 必填。
    web_search: Literal["off", "duckduckgo", "tavily"] = "off"
    web_search_api_key: SecretStr | None = None
    web_fetch: bool = False

    # 长期记忆：模型可以把值得记住的事（常错的知识点、目标院校、答题偏好）存下来，
    # 下次会话开始时追加到提示词里。默认关闭，行为和以前完全一样。
    # memory_path 是 SQLite 文件，和 config_file 一样相对启动目录；留空表示不存。
    memory_enabled: bool = False
    memory_path: Path | None = Path("data/memory.db")
    # 条数上限，超了淘汰最旧的。
    memory_max_notes: int = Field(default=50, ge=1, le=1000)

    # 历年真题题库：由导入命令写入（`python -m asktolearn.bank.cli import`）的独立 SQLite 文件，
    # 素材是复制出来的图片。都不进仓库，backup / Docker 时要和配置一起放进挂载的卷。
    # 不跟随记忆开关；库不存在时 /bank 接口返回 404。
    bank_path: Path | None = Path("data/bank.db")
    bank_assets: Path | None = Path("data/bank-assets")
    # 最近一次导入报告，`GET /bank/report` 和配置页的题库区读它。
    bank_report: Path | None = Path("data/bank-report.json")

    # 语义检索：OpenAI 兼容的 `{base_url}/embeddings`，如 text-embedding-3-small。
    # base_url 和 model 都设置才启用；只配一半不报错，按未配置处理（不阻塞启动和保存）。
    # 题目文本会发到这个服务。
    embedding_base_url: str | None = None
    embedding_model: str | None = None
    embedding_api_key: SecretStr | None = None
    # 0 表示不发 dimensions，用服务端的默认维度。
    embedding_dimensions: int = Field(default=0, ge=0)
    # 查询侧的 instruction（如 bge 的「为这个句子生成表示以用于检索文章：」）。
    # 只拼在检索的查询向量前，不进题面文本、不进指纹，改它不用重跑索引。
    embedding_query_instruction: str | None = None

    # 用户账号数据库（邮箱、密码摘要、昵称、头像文件名）。头像图片在 static/avatars，
    # 数据库只记文件名；同一目录下的 users/<user_key>/ 放各用户自己的记忆 / 学习 / 摘要库。
    users_path: Path | None = Path("data/users.db")
    # Redis 是必需组件：图形验证码（5 分钟）和登录会话（30 天）都存 Redis，不落 SQLite。
    # 本地默认连本机 6379；Docker 镜像内置并自动启动 redis-server。
    redis_url: SecretStr = SecretStr("redis://127.0.0.1:6379/0")

    # 非本机访问后端时靠用户登录会话保护数据接口；后台账号密码只能来自环境变量。
    admin_username: str | None = None
    admin_password: SecretStr | None = None
    cors_origins: list[str] = _TAURI_ORIGINS

    @field_validator(
        "config_file",
        "users_path",
        "memory_path",
        "compaction_path",
        "bank_path",
        "bank_assets",
        "bank_report",
        mode="before",
    )
    @classmethod
    def _empty_path_means_off(cls, value: object) -> object:
        # 环境变量写成空值时，Path("") 会变成当前目录；留空表示不存，而不是存到当前目录。
        return None if value == "" else value

    @model_validator(mode="after")
    def _require_users_file(self) -> "Settings":
        if self.users_path is None:
            raise ValueError("用户数据库路径不能为空（ASKTOLEARN_USERS_PATH）")
        return self

    @model_validator(mode="after")
    def _require_redis_url(self) -> "Settings":
        if not self.redis_url.get_secret_value().strip():
            raise ValueError("Redis 是必需组件，ASKTOLEARN_REDIS_URL 不能为空")
        return self

    @model_validator(mode="after")
    def _thinking_needs_deepseek_provider(self) -> "Settings":
        # 其他方言下该设置不会发给模型，静默忽略会让人以为已经生效。
        if self.llm_thinking is not None and self.llm_provider != "deepseek":
            raise ValueError("思考强度（thinking）只在 provider=deepseek 时有效。")
        return self

    @model_validator(mode="after")
    def _speech_services_are_complete(self) -> "Settings":
        for name, base_url, model in (
            ("STT", self.stt_base_url, self.stt_model),
            ("TTS", self.tts_base_url, self.tts_model),
        ):
            if (base_url is None) != (model is None):
                raise ValueError(f"{name} 的 base_url 和 model 必须同时设置或同时留空。")
        return self

    @model_validator(mode="after")
    def _tavily_needs_api_key(self) -> "Settings":
        if self.web_search == "tavily" and self.web_search_api_key is None:
            raise ValueError("联网搜索选 Tavily 时必须填写 API Key。")
        return self

    @model_validator(mode="after")
    def _ref_text_needs_ref_audio(self) -> "Settings":
        if self.tts_ref_text is not None and self.tts_ref_audio is None:
            raise ValueError("TTS 设置了 ref_text 就必须同时设置 ref_audio。")
        return self

    @model_validator(mode="after")
    def _memory_needs_a_file(self) -> "Settings":
        # 静默不存会让人以为记忆坏了。
        if self.memory_enabled and self.memory_path is None:
            raise ValueError("开启了记忆（memory_enabled）就必须设置 memory_path。")
        return self

    @model_validator(mode="after")
    def _compaction_needs_a_file(self) -> "Settings":
        if self.compaction_enabled and self.compaction_path is None:
            raise ValueError("开启了压缩（compaction_enabled）就必须设置 compaction_path。")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
