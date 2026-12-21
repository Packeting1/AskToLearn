# AskToLearn

面向考研学生的 AI 学习软件：文字 / 语音 / 图片提问，流式回答，语音朗读；配套真题题库、模拟考试、学习计划、长期记忆与学情分析。

> 开发约束与代码规范见 [`AGENTS.md`](.agents/AGENTS.md)，界面规范见 [`docs/DESIGN.md`](docs/DESIGN.md)，AI 交互扩展设计见 [`docs/AI-INTERACTION.md`](docs/AI-INTERACTION.md)。

## 当前状态

- 客户端优先适配 iPad 和分屏窗口，Windows 桌面端共用工作区布局。后端地址固定为 `https://yoswitassistant.mob-mob.com/`，客户端不再提供自定义连接设置；用邮箱注册 / 登录账号即可使用。
- 在「资料」导入 PDF、DOCX 或图片，可从笔记回到摘录所在的 PDF 页。打开「学习 → AI 短练」，或选中讲义文字，按回忆、解释、迁移的顺序练两题。改动和验证记录见[产品改进跟踪](docs/PRODUCT-PROGRESS.md)。
- 已完成：前后端脚手架；**用户系统**（邮箱作为账号主键、密码 PBKDF2 摘要、图形验证码、昵称、后端自带头像选择、登录会话、修改自己的密码；验证码与登录会话存必需的 Redis；各用户数据按 `user_key` 隔离；后台 `/admin` 用环境变量账号密码登录；全局访问令牌已移除）；固定后端地址 `https://yoswitassistant.mob-mob.com/`；文字 / 图片提问 → 流式回答（markstream 渲染 Markdown、代码、LaTeX）；STT 语音输入、TTS 边生成边朗读（变速不变调、公式转中文）；联网搜索与网页抓取；按条思考强度；`/capabilities` 能力探测；配置页 `/admin`（保存即热更新）；长期记忆；长对话压缩；教学工具（出题卡、询问卡、看画板、思维导图、讲解细度）；生成式界面（回答里的 ```openui 围栏渲染成图表 / 可拖动滑块的曲线和几何图 / 表格 / 分步卡片 / 翻转记忆卡 / 可点的小测验）；作答记录、FSRS 掌握度、错题本、学生画像；题库（导入 / 校对 / 统计 / 判分 / 检索 / 语义检索）、主观题批改、模拟考试；笔记本、学习计划（日 / 月、进度、AI 评价）、问卷与学习分析、AI 建议卡、会话学科分组；界面已统一到 iOS 设计语言（antd 6 + `@ant-design/x` 2）。
- 未完成：Harness 的 Guardrails 与 Planning、sidecar 打包（桌面端需手动先启动后端）、令牌安全存储（现在存前端 localStorage）。
- 已决定：用户系统用邮箱主键 + PBKDF2 密码摘要，验证码用 `captcha` / Pillow，Redis 是必需组件（验证码和登录会话必须存 Redis），头像文件随后端打包（数据库只记文件名）；后台账号密码只通过环境变量 `ASKTOLEARN_ADMIN_USERNAME` / `ASKTOLEARN_ADMIN_PASSWORD` 配置，用户登录会话就是接口凭证；LLM 用 OpenCode Go 上的 `deepseek-v4.1-flash`（思考不关闭）；STT / TTS 用远程 OpenAI 兼容服务（mlx-audio：Qwen3-ASR / fish-audio-drama-3 克隆音色）；模型、厂商、密钥只在后端配置；默认离线模型 `test`（固定文本，用于调试界面）。
- 文档与代码不一致时以代码为准，并同步更新 `README.md` 与 `AGENTS.md`。

## 技术栈

| 层 | 选型 | 说明 |
|---|---|---|
| AI 层 | `pydantic-ai`（V2）+ 选择性 `pydantic-ai-harness` | 见“AI 层” |
| 后端 | Python ≥3.11、FastAPI、`uv`、`httpx` | HTTP / SSE 服务 |
| 前端 | Tauri 2 + Vite + TypeScript + React，`pnpm` | AI SDK 的 `useChat` 对接后端 |
| 组件库 | `antd` 6 + `@ant-design/x` 2 | 布局用 antd，消息 / 输入 / 会话 / 欢迎页用 x |
| Markdown | `markstream-react` + `katex` + `stream-diffs`；代码用 x 的 `CodeHighlighter`，图表用 `Mermaid` | 见“前端 → 渲染” |
| 生成式界面 | `@openuidev/react-lang` + `@openuidev/intelligent-ui-library` | 回答里的 ```openui 围栏，见“前端 → 渲染” |
| 存储 | SQLite（账号 / 记忆 / 学习 / 摘要 / 题库）+ Redis（必需：验证码、登录会话） | 对话历史和画板在前端 IndexedDB，按登录邮箱分库 |
| 打包 | Tauri sidecar（PyInstaller） | iPad 不可用 |

## 架构

```
前端 (Tauri WebView / iPad)
   │  文字 + 图片(data URI) / 录音(16 kHz WAV)   ▲  流式数据 (Vercel AI Data Stream) / TTS 音频
   ▼                                              │
FastAPI 后端
   ├─ /auth /avatars → 图形验证码、注册 / 登录 / 退出、用户资料、后端头像
   ├─ /chat          → pydantic-ai Agent 流式输出（图片、thinking、client_context）
   ├─ /stt /tts      → 转发 OpenAI 兼容语音服务（TTS 流式透传 WAV）
   ├─ /capabilities  → {vision, stt, tts, thinking, learning, quiz, board_view, ask_student, board_glance, bank, embedding, suggest}
   ├─ /board/glance  → 画板旁观（单轮、无工具、最低思考档）
   ├─ /classify      → 会话学科分类（政治 / 数学二 / 英语二 / 408 / 其他）
   ├─ /suggest       → 追问建议（最多 3 条短问句，方向错开）
   ├─ /bank          → 题库：试卷 / 题目 / 统计 / 作答 / 批改 / 模拟考 / 检索
   ├─ /learning /memory /notebook /plan /survey /learning/analysis → 学习类数据
   ├─ /admin         → 配置页（环境变量后台账号密码登录）+ /admin/api
   ├─ Redis（必需）  → 图形验证码（5 分钟）与登录会话（30 天）
   └─ 存储：users.db（账号）
            users/<user_key>/memory.db（每用户的记忆 + 学习 + 计划 + 问卷 + 分析）
            users/<user_key>/compaction.db、bank.db（题库共享 + 作答 / 标记 / 考试按 owner 隔离）
```

- 语音链路：`/stt` 得到文字填入输入框，用户确认后走同一条 `/chat`；TTS 在回答之后可选，按句流式合成播放。
- 客户端只认识后端：LLM / STT / TTS 的厂商、模型、密钥全部只在后端。

### 后端接口一览

- `/auth`：`GET /auth/avatars`（后端头像文件名列表）、`GET /auth/captcha`（`captcha` + Pillow 生成 PNG，返回一次性的 `id / image / expires_in`，验证码存 Redis）、`POST /auth/register`（邮箱、密码、验证码 id + 答案、昵称、头像文件名）、`POST /auth/login`、`POST /auth/logout`、`GET /auth/me`、`POST /auth/change-password`（登录用户输入当前密码和新密码）。
- `/avatars/*`：静态头像图片（只由前端 `<img src>` 加载；数据库只记文件名，如 `HumanFace.png`）。
- 后端不再有全局访问令牌：`/health`、`/capabilities`、`/auth/*`、`/avatars/*` 和 `/admin` 页面公开；普通数据接口（对话 / 学习 / 记忆 / 题库作答等）都要求登录用户会话 `Authorization: Bearer <用户令牌>`；登录之后会话令牌就是接口凭证。
- `/admin/api/login` 用环境变量 `ASKTOLEARN_ADMIN_USERNAME` / `ASKTOLEARN_ADMIN_PASSWORD` 登录，返回后台令牌（12 小时、内存会话）；`/admin/api/*` 和共享题库管理接口用该后台令牌。
- `/chat`：流式回答，请求体可带 `thinking`、`client_context`（画板、正在读的文件、本地时间、讲解细度）。
- `/stt`、`/tts`：语音转写 / 合成（TTS 请求带 `stream: true`，前端增量解码多个完整 WAV 分块）。
- `/memory`：长期记忆增删改查（关闭时 501）。
- `/learning`：掌握度、错题本、画像、作答记录、学习分析。
- `/learning/drills` 提供两题短练、作答、复盘和历史报告，依赖学习存储。
- `/notebook`、`/plan`、`/survey`：笔记本、学习计划、问卷。
- `/bank`：`papers`、`questions`、`topics`、`stats`、`review`、`attempts`、`grade`、`rubrics`、`marks`、`recommend`、`search`、`embeddings/*`、`assets/*`、`report`。
- `/bank/exams`：组卷、考场、保存作答、行为上报、交卷、批改、成绩、观察、导出 Word。
- `/classify`、`/suggest`、`/board/glance`、`/capabilities`、`/health`。
- `/admin/api`：`login` / `logout` 与配置读写、测试（保存前先校验候选设置，失败 422 且不改运行中配置）。

## 目录结构

```
AskToLearn/
├─ README.md
├─ AGENTS.md
├─ docs/                  # DESIGN.md 等设计文档
├─ start-backend.bat / start-frontend.bat
├─ backend/
│  ├─ pyproject.toml / Dockerfile / .dockerignore / .env.example
│  ├─ src/asktolearn/
│  │  ├─ app.py config.py runtime.py __main__.py
│  │  ├─ static/          # /admin 的 admin.html/css/js；avatars/ 是后端自带头像 PNG
│  │  ├─ api/             # chat speech memory learning notebook plan bank bank_exams
│  │  │                   # capabilities health admin classify suggest auth accounts deps
│  │  ├─ agents/          # tutor prompts tools context web
│  │  ├─ services/        # speech memory learning concepts mistakes answers profile_store
│  │  │                   # fsrs notebook plan exercises actions compaction summaries
│  │  │                   # conversation_topics suggest survey survey_catalog
│  │  │                   # survey_generation analysis database llm mindmap
│  │  │                   # users captcha user_context admin_auth
│  │  └─ bank/            # schema models store embeddings grading exams exam_store
│  │                      # observations export cli importers recommend topics report jsliteral
│  ├─ data/               # 运行时生成（已 gitignore）：config.json、*.db、bank-assets
│  └─ tests/
└─ frontend/
   ├─ src/
   │  ├─ App.tsx
   │  ├─ components/      # 界面组件（实现说明见“前端”各节）
   │  ├─ hooks/           # useChat 周边、画板、浮层、历史、偏好、能力等
   │  ├─ styles/          # settings / bank / bank-exam / exam-result 等
   │  └─ lib/             # backend http chat 历史 画板 朗读 题库 考试 分类 等纯逻辑
   └─ src-tauri/          # Rust 壳；iOS 配置在 Info.ios.plist 与 src/lib.rs
```

## 开发环境

- 本机：Python 3.14、uv、Node 26、pnpm、Rust（MSVC）、WebView2。
- 新终端才有 Rust PATH；找不到 `cargo` 时重启终端，或：
  `$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')`
- Shell 是 Windows PowerShell 5.1：不支持 `&&` / `||`，用 `;` 并检查 `$LASTEXITCODE`。
- iPad 构建需要 macOS + Xcode。

## 命令

```powershell
# 后端（backend/）
uv sync
uv run asktolearn                  # http://127.0.0.1:8000 ，配置页 /admin
uv run pytest
uv run ruff check .
uv run ruff format .
uv run pyright

# 题库（源目录在仓库外，只读）
uv run --no-sync python -m asktolearn.bank.cli import --root <qbank> --since 2016
uv run --no-sync python -m asktolearn.bank.cli embed      # 建语义索引，--force 全部重嵌

# 前端（frontend/）
pnpm install
pnpm tauri dev        # 桌面窗口，需后端已运行
pnpm dev              # 浏览器版 http://localhost:1420
pnpm typecheck / lint / test / build
```

- 桌面端要开两个终端：先 `start-backend.bat`，再 `start-frontend.bat`。

## Docker 部署

```bash
docker build -t asktolearn-backend backend
docker run -d --name asktolearn --restart unless-stopped -p 8000:8000 \
  -v asktolearn-data:/data \
  -e ASKTOLEARN_ADMIN_USERNAME=admin \
  -e ASKTOLEARN_ADMIN_PASSWORD='<后台密码>' \
  -e ASKTOLEARN_BANK_PATH=/data/bank.db \
  -e ASKTOLEARN_BANK_ASSETS=/data/bank-assets \
  -e ASKTOLEARN_BANK_REPORT=/data/bank-report.json \
  asktolearn-backend
```

- 多阶段构建：构建阶段 `uv sync --locked --no-dev --no-editable` 装进 `.venv`，运行阶段只复制 `.venv`。基础镜像 `python:<3.14>-slim` + `ghcr.io/astral-sh/uv`。
- 镜像内通过 `apt-get install redis-server` 自动安装 Redis，并在启动命令里自动拉起（`ASKTOLEARN_REDIS_URL=redis://127.0.0.1:6379/0`）；Redis 是必需组件，也可以改环境变量连外部 Redis。
- 容器里 `HOST=0.0.0.0`，不再需要全局访问令牌；数据接口靠用户登录会话保护，后台 `/admin` 靠 `ASKTOLEARN_ADMIN_USERNAME` / `ASKTOLEARN_ADMIN_PASSWORD` 登录。
- 配置在 `/data/config.json`（含密钥），账号在 `/data/users.db`，各用户学习库在 `/data/users/`，Redis 数据在 `/data/redis/`；要持久化就挂卷；容器以 uid 10001 运行，挂宿主机目录要 `chown 10001`。
- `.dockerignore` 排除 `.env`、`data/`、`tests/`、`.venv`。
- `HEALTHCHECK` 用 Python 请求 `/health`（镜像无 curl）。
- Dockerfile 不用 BuildKit 专有语法（无 `RUN --mount`、`# syntax=`、heredoc），经典构建器可用。
- 题库导入：解压 qbank 到宿主机 → 停容器 → `docker run --rm -v <vol>:/data asktolearn-backend chown -R 10001:10001 /data` → 后台 `python -m asktolearn.bank.cli import --root /qbank --since 2016 ...` → 建索引 `POST /bank/embeddings/index`。完整脚本见 git 历史。
- iPad 的麦克风需要 HTTPS：容器只提供 HTTP，前面放反向代理并保留 `Host` 头。
- `/chat` 响应带 `X-Accel-Buffering: no` 和 `Cache-Control: no-cache`，否则 nginx 会缓冲流式回答。已在 Plesk 反代下实测有效。
- **未实测**：开发机没有 Docker 引擎，Linux 专有部分（镜像、用户、卷、HEALTHCHECK）未在本机验证。

## AI 层

- 用 `pydantic-ai` V2，后端装 `pydantic-ai-slim` + 所需 extras；`pydantic-ai-harness` 固定到具体小版本（如 `~=0.77.0`）。
- Harness 只用 `Memory`、Compaction、Guardrails、Planning；不使用 `Coder`、`Shell`、`FileSystem`、`LocalWorkspace` 等能读写文件或执行命令的能力。
- 模型标识、base URL、API Key 全部来自配置；优先 OpenAI 兼容接口。
- 一次性模型调用统一走 `services/llm.py` 的 `run_once(model, instructions, prompt, model_settings, output_type, max_wait)`：压缩摘要、学习分析、问卷生成、主观题批改、画板旁观、分类、观察都用它；`quick_model_settings` / `session_id_for` 也在这里。
- 当前模型 `deepseek-v4.1-flash`（`https://opencode.ai/inference/go/openai/v1`，支持图片，思考强度只有 low / high / max）：
  - 要设 `ASKTOLEARN_LLM_PROVIDER=deepseek` 才有正确的 `reasoning_content` 和 `reasoning_effort`；`openai` 方言会静默忽略 `thinking`。
  - `deepseek` 方言没有 API Key 时构造 provider 就失败，配置页要“方言 + 密钥”一起保存。
  - OpenCode Go 要求客户端自己的 User-Agent 和每个对话稳定的 `x-opencode-session`：配置 `ASKTOLEARN_LLM_USER_AGENT`、`ASKTOLEARN_LLM_SESSION_HEADER`，会话值由 `/chat` 的对话 id 经 UUIDv5 派生。免费 `*-free` 模型只能在本家客户端用。
  - 请求头在 `build_model_settings()` 一次算全；运行时 `model_settings` 是浅合并，分开传会丢 User-Agent。
- 思考内容以 `reasoning` 片段流到前端，用 `Think` 显示；多轮按 `reasoning_content` 带回模型。历史不存思考过程。
- 联网工具（`agents/web.py`）：`web_search`（关闭 / duckduckgo / tavily）与 `web_fetch`。本地工具把结果包成 `ToolReturn(metadata=[SourceUrlChunk])`，适配器转成 `source-url` 片段；元数据不发给模型。网页抓取在后端做，带 SSRF 防护。
- Agent 定义按职责拆在 `agents/`；依赖通过 `deps` 注入。
- 流式协议用 `VercelAIAdapter`；`api/chat.py` 的 `AI_SDK_VERSION` 和前端 `ai` 包主版本一致（现在都是 7）。
- 离线 `test` 模型用 `TestModel(call_tools=[])`，不调用任何工具。

### 提示词与工具

- 提示词按主题拆在 `agents/prompts.py`（CORE、EXPLAIN、QUIZ、GENERATIVE_UI、BOARD、STUDENT、PROFILE、MEMORY、MEMORY_PROFILE、PLAN、SUGGEST、SEMANTIC_SEARCH、WEB 等），`build_instructions(web, vision, memory, learning)` 按能力拼装。
- `instructions` 顺序：静态拼装 → 记忆 → 学习情况 → 学生自评 → 学习计划 → 环境信息；后五项每次请求重读，读失败只丢这一项。
- 外部工具（前端执行）：`ask_question`（单选）、`ask_student`（问学生）、`view_board`（看画板，要 vision）、`propose_action`（建议动作）。服务端立即返回的：`show_mindmap`（缩进大纲，校验在 `services/mindmap.py`）。
- 外部工具协议：Agent 的 `output_type=[str, DeferredToolRequests]`；模型调外部工具时以 `CallDeferred` 结束这一轮，前端把输出写进 `tool-<名>` part（`state: output-available`）再提交续跑。
  - `ask_question` 输出 `{choice, elapsed_ms}` 或 `{skipped: true}`；`ask_student` 输出 `{choice?, text?}` 或 `{skipped: true}`；`view_board` 输出图片或 `{empty: true}` / `{omitted: true}`；`propose_action` 输出 `{accepted: bool}`。
  - `present_history` 在发给模型前把工具输出转成文字（所选项、对错、概念等）；`view_board` 只保留最新一轮图片。
- 作答记录：`/chat` 派发前扫描历史；`ask_question` 对错由服务端按题目 `answer` 判；`record_quiz(..., snapshot=...)` 靠 `tool_call_id` 幂等，对错都存快照，答错同事务进错题本；跳过的、下标非法的不记。存储失败只记日志。
- 自编题在发给前端前按题目内容稳定洗牌（`services/exercises.py` 的 `shuffled_quiz_args`）：正确选项不再总在第一个，判分、历史记录和模型看到的字母都用洗牌后的同一份 options / answer。
- `ask_student` 带 `profile_key` 且学生作答时自动 `set_profile`，只认历史里最后一条消息。询问卡同一对话最多两次（画像写入不受限）。
- 提示词要求：分步骤、指出知识点、数学用 LaTeX、不确定时说明、默认中文；`PROFILE` 段要求 `set_profile` 可随时覆盖。压缩时只保留出题 / 询问各一行的结论。

### 长对话压缩

- 开关 `ASKTOLEARN_COMPACTION_ENABLED`（默认关）、比例 0.6、窗口 128000、超时 20 秒、摘要库 `compaction.db`；前三项和超时可在配置页改。
- `/chat` 前估算 token（中文 1 字 1、其他 4 字符 1、图片 1000、工具输出按文字长度算），超过窗口 60% 就把较早轮次摘要成一条 `[前情提要]` 的 user 消息，保留最近 6 条且不拆一轮。
- 摘要滚动：按对话 id 存“覆盖到第几条 + 指纹 + 文本”，指纹对得上就只合并新进入区间的消息，否则从头总结；上限 400 字。只发正文（图片占位、思考 / 工具不进摘要，出题 / 询问各留一行）。
- 摘要发生在响应头之前，只等 `compaction_timeout`，deepseek 方言固定 `low`；任何失败都原样发送。
- 摘要不回写前端历史。

### 追问建议 / 学科分类 / 画板旁观

- `/suggest`：最近 6 条文字消息 + 画像 / 薄弱点 → 结构化 `{questions}`，最多 3 条、每条 ≤18 字、点到具体对象，方向错开（追问细节 / 要例子或换讲法 / 请你出题练习），追问不写死在前端；`run_once` + 最低思考档 + 10 秒超时；失败 503，前端静默。前端按“最后一条回答的 id”存结果，同一条只请求一次。
- `/classify`：`{text ≤2000, title?}` → `{subject, topic, confidence, source}`。模型优先，失败 / 超时（8 秒）/ 校验失败退回关键词启发式；不写库、不记记忆。前端任何失败都当 `null`。
- `/board/glance`：要 vision；收 data URI 图片 + 可选题干 / 上下文，单轮无工具无记忆、最低思考档、20 秒超时；只指第一处明显错误，没可核对内容回 `OK` → `{note: null}`。同一进程两次至少隔 10 秒（429）。

## 记忆与学习

### 长期记忆

- SQLite `notes(id, text, created_at, kind)`，文本归一化去重，超过 `max_notes` 淘汰最旧；开关 `memory_enabled`（默认关）、条数上限可在配置页改，路径只能环境变量。
- 开启后模型多 `remember` / `forget` 工具，每轮注入最近 20 条 / 1k 字。

### 学习存储

- `services/learning.py` 是门面，表按职责拆在 concepts / mistakes / answers / profile_store，时间工具在 `learning_time.py`；和记忆共开关、共文件，关闭时接口 501。
- 表：
  - `concepts`：知识点、作答次数、正确率、FSRS 稳定度 / 难度 / 到期时间。
  - `quiz_results`：按 `tool_call_id` 幂等，保留最近 2000 条，带题目快照。
  - `mistakes`：错题本，保留最近 500 条；主观题错题 `options=[]`、`answer` / `choice` 是 `{"text": ...}`。
  - `profile`：固定画像键（goal、exam_date、stage、subjects、study_hours、level、style），值 ≤200 字。
  - `drills` 按练习 ID 保存阶段、题目、作答、思路和报告。版本号用于防止重复提交。
- FSRS-5（`services/fsrs.py`）：答错 Again、答对且 >90 秒 Hard、其余 Good；间隔 1~365 天，目标保持率 0.9。
- `build_learning_instructions()` 注入画像、薄弱点、到期项，有长度上限，读失败只丢这一项。

### AI 短练

从「我的学习」进入时，优先推荐到期且仍有错题的考点，再依次查看到期项、未攻克错题、薄弱项、逾期日计划和最近练过的考点。可以改为自选考点，也能从首页复习、错题、已作答的真题、笔记和文件选区进入。想用原先的对话复习，可点「在对话里逐个复习」。

1. `POST /learning/drills` 按考点或摘录生成第一道自编单选题。按考点出题时，取同考点最近四条作答及相关短练的原始思路。离线模型可用 `demo: true` 体验固定的百分比练习，示例只保存练习进度和报告。
2. `POST /learning/drills/{id}/{number}/answer` 提交最终选择、提示级别、改答次数和作答用时。可附上把握度 `confidence`，接受 `guess`、`unsure`、`sure`。服务端判分，在同一事务里更新短练进度、作答记录、FSRS 和错题本。猜对、答对但不确定、用过提示、改过答案或耗时超过 90 秒时，正确作答记为 Hard。
3. `POST /learning/drills/{id}/{number}/reflect` 提交思路，可留空。首题返回反馈和换情境的迁移题，第二题返回报告与下一次建议。反馈生成失败可在原题重试。`number` 从 1 开始，重发已处理阶段会返回当前状态。
4. `GET /learning/drills?offset=0` 按创建时间从新到旧列出记录，每页 20 条。`DELETE /learning/drills/{id}` 移除短练与报告，保留已计入学情的作答和错题。
5. `GET /learning/drills/focus` 提供一条未完成练习和最多三个值得复核的考点。续练时，历史接口可用 `first` 指定首条记录，加载后续页沿用该参数。学情页也可以直接点某个知识点旁的「短练」。
6. 若模型离线或反馈失败，已提交的题目可用 `POST /learning/drills/{id}/{number}/finish` 保存思路并结束练习，直接显示已有解析。此操作需要后端可访问，无须再调用模型。第一题这样结束会跳过第二题。
7. 非示例报告可点「加入日计划」。默认选择设备本地日期的次日，内容和日期均可改，确认后才调用 `POST /plan`。请求带 `reuse_existing: true` 时同日同范围同文字的计划会沿用原记录和进度。

### 学习计划

- 同开关同文件。`plan_items` 上限 300；`scope` 为 `day` / `month`；`done` 与 `progress` 是同一件事（100 ↔ true），每次改动写 `updated_at`。
- AI 工具 `set_plan` / `get_plan` / `update_plan_item`；日计划和月计划分开替换，带 `id` 的项原地更新。

### 笔记本

- 同开关同文件。`bookmarks` 上限 500，`text ≤4000`、`note ≤500`；按 `q` 分页（`items / total / has_more`），同一会话同一 text 重复收藏返回原条目。

- 「AI 辨析」可跨搜索选取 2–3 段摘录，各取前 1500 字。预览会把提问放到新对话输入框，确认发送后才交给模型。提问要求先出一道辨析题，等学生回答后再引用原句、解释判断条件并追问。
- 编辑备注或离开再回来会保留已加载的页。备注保存失败可在本次打开的应用里重试。导出为 Markdown，范围随搜索词变化，会取完全部命中页，保留日期、来源、PDF 页码和备注。清空入口在更多菜单里。

### 问卷

- `survey_sections` / `survey_answers`：基本情况静态 7 题对应画像键；分科生成 8–15 道 scale + ≤3 道补充题，模型失败回退静态大纲；答案整批校验后写入。
- `build_survey_instructions` 注入自评（≤600 字），与做题记录冲突时以做题记录为准。

### 学习分析

- `analysis` 表保留最近 10 份；输入全部由服务端拼，无工具、最低思考档、45 秒超时；没有数据 409，两次调用至少隔 30 秒。
- 分析文本是模型输出，不回灌后续提示词。

### AI 建议与受控动作

- `propose_action`（`services/actions.py`）是外部工具，后端只建议、不执行；学生点“好”后由前端调用已有界面入口。
- 白名单：`open_learning`、`open_plan`、`open_bank`、`open_notebook`、`open_profile`、`open_settings`、`start_review`、`start_quiz`、`new_conversation`、`add_review_concept`、`bookmark_answer`。
- 可选参数把学生送到更准的位置：`year` / `subject` / `topic` / `kind` / `question_id`（真题）、`date`（计划）、`tab`（学习 / 资料 / 设置）、`concept` / `concepts`（复习 / 出题 / 笔记本）、`text`（收藏）。`services/actions.py` 的 `ACTION_PARAMS` 会清掉和动作无关的参数，前端 `parseAction` 再做一次边界截断。
- `title` 1–40 字、`detail` 1–160 字；每对话最多 2 张建议卡，同一动作只提一次；忽略也算次数。
- 前端 `parseAction` 校验后渲染建议卡；`planAction` 映射到界面，功能不可用时给中文提示。`add_review_concept` / `bookmark_answer` 仍然只是建议，学生点「好」后由前端调用已有的加入复习 / 收藏接口，可在「我的学习」和笔记本里撤销。

### 伴学老师（观测与提示）

- `/chat` 的 `client_context` 除画板 / 文件 / 本地时间 / 讲解细度外，还带当前界面（面板、页签、真题题号、考试 id）和学习摘要（到期、薄弱考点、今日计划、考试倒计时）；校验和提示词在 `agents/context.py`，前端构造在 `lib/chat.ts` + `lib/view.ts`。
- `describe_context()` 每次最多 6 行，只写事实，不写「请根据以上信息」。
- `POST /assist`（`api/assist.py`）：做题提示、连错、犹豫、逾期、临考、回归、选区、保存失败的一句话提示；`run_once` + 8 秒超时、1.5 秒限流，失败/没把握都返回 `{hint: null}`。
- 前端 `HintPanel` 在出题卡、对话真题卡、刷题页提供 1→3 级提示；学生不点不给，考试页不接。
- `TeacherProvider` + `TeacherNotice`（`hooks/useTeacher.tsx`、`components/TeacherNotice.tsx`）：卡题 2 分钟、同考点连错 2 次、改选项 3 次、打开时计划逾期 / 临考 / 隔天回归，会走 `lib/teacherSignals.ts` 的阈值、10 分钟间隔和每场 3 次预算，再请求 `/assist`；考试模式零打扰，失败静默；「知道了」写入 24 小时关闭记录，「问问 AI」把提示送进输入框。
- 欢迎页 `TodayBrief` 用到期数、计划逾期、考试倒计时、上次会话、上次停在哪和没做完的事给一句最紧迫的提醒；晚上或计划完成时 `DailyWrap` 用本地数据收三行。`lib/coach.ts` 只在本地记「上次离开 / 上次界面 / 上次会话 / open loop / 下一步 / 已关闭的提示」，不存正文。
- 做题卡答错后给「为什么错」「来一道变式」，答对后给「我讲讲」（teach-back）；都只把整理好的话送进提问通道，不自动发。题目头显示考点、分值和保守的建议用时。
- 选中文字「没懂」直接引用提问，只讲这一段。

## 历年真题题库

### 存储与考点

- 独立 SQLite：`ASKTOLEARN_BANK_PATH` / `BANK_ASSETS` / `BANK_REPORT`（只能环境变量）。没导入时读接口 404、`/capabilities.bank=false`。
- 表：`papers`、`sections`（材料）、`questions`（`options` / `answer` / `images` / `tags` JSON；`topic` 是考点，`chapter` 只有 408 有；`retired=1` 保留但不进列表统计）、`topics`（受控词表）、`question_marks`、`attempts`、`rubrics`、`question_embeddings`、`question_revisions`，以及考试三表。
- 考点归并（`bank/topics.py`）：NFKC + casefold、去掉“以及 / 及其 / 的”、统一“和 / 、 / &”为“与”、抹掉标点空白（保留 `+` `#`），只归并写法不归并词义；SQL 函数 `topic_key()` / `topic_display()` 在连接时注册，规则改了不用重导入。

### 导入

- 一份卷一个事务，单题失败只跳过；重复导入 upsert，源里没有的题标 `retired`，`verify='manual'` 的整行保留。
- 四个来源适配器在 `bank/importers/`（政治、数学二、英语二、408）；数学卷的 JS 用纯 Python 解析（`jsliteral.py`，不 eval）。素材复制到 `<assets>/<subject>/<year>/`，DB 只存相对路径。

### 接口与作答

- 列表 / 试卷详情 / 搜索不带答案；只有作答、批改、review、PATCH 返回。
- 作答 `POST /bank/attempts`：选择题服务端判（多选严格一致），文本题 `correct=null`；`attempt_id` 幂等；有学习存储时按题目 `topic` 记掌握度，答错的单选进错题本。
- 按掌握度挑题（`bank/recommend.py`）：先薄弱 / 到期考点下做错过的题，再没做过的，最近答对的不再推；没有记录时随机并标 `fallback`。Agent 工具 `pick_weak_questions`（≤5）只在题库就绪且有学习存储时注册。

### 主观题批改

- 评分表 = 2–12 条采分点（知识点 / 论断、判定标准、分值），按题目总分缩放后缓存；模型两次不合格就按参考答案要点均分兜底（`source=fallback`）。`GET|PUT /bank/rubrics/{id}` 可人工校对 / 重新生成。
- 模型只逐点判 `hit` / `partial` / `miss` 并引用原话，分数由服务端 `point_score` 换算（hit 满分、partial 一半向上取到 0.5、miss 0）；编号漏 / 重 / 多、坐标越界、错误类型都算不合格，重试一次后 503。
- 判定口径：同义改写 / 口语化 / 顺序不同 / 正确自编例子都算 hit；只写原理不结合材料、只抄材料、写相邻原理是 partial；只有答非所问和真错才 miss。
- 掌握度按得分率 ≥0.8 Good、0.5–0.8 Hard、<0.5 Again；`viewed_answer=true` 只存档不记掌握度；<0.5 写进错题本。
- 图片只收 `data:image/png|jpeg`、≤8 MB，存 `bank-assets/answers/`；`llm_vision` 关闭时带图 409。同一题两次批改至少隔 10 秒（429），预算 45 秒。

### 搜索与语义索引

- `GET /bank/search`：关键词（题干 / 选项 / 考点 LIKE，最多 50）+ 语义（余弦前 50），用 RRF 合并；结果带 `matched: keyword|semantic|both`，不带答案。嵌入失败只退回关键词。
- 语义索引：云端 OpenAI 兼容 `/embeddings`，地址和模型都配了才启用；文本嵌入（删 Markdown 图片），指纹含模型 + 维度 + 文本；向量存 float32 BLOB，不引 numpy。`index_questions` 按 id 分批，`limit` 只数真正嵌入的题。配置页可看覆盖率并分批建索引。

## 模拟考试与作答观察

- 表：`exams`、`exam_questions`、`exam_answers`（多 `correct` / `score` / `grade` 三列，交卷前不返回）。
- 组卷（`bank/exams.py`，纯函数）：四科 180 分钟。`real` 取整卷；`simulated` 按最近一年题型题数做槽位，从全库非作废且有答案的题抽，带材料的整块取，考点权重按近十年、年份分散、同题不重复、随机种子固定。题库不够时宁可少题，不编题。
- 接口：创建、列表、详情（带 `remaining_seconds`）、保存作答（整题覆盖）、行为上报、草稿截图、交卷、逐题批改、成绩、观察、删除。
- 交卷：选择题服务端判、没作答算 0、缺答案的记 `unscored`；主观题空着 0 分，写了进 `pending`。没有待批项直接 `graded`。
- 逐题批改复用 4c 的评分表与 `grading.grade`，结果同时写 `attempts`（`exam:<exam_id>:<question_id>`，幂等）和 `exam_answers`。
- 考试也更新掌握度 / 错题本，`tool_call_id` 同上，学习存储关闭或写失败只记日志。
- 成绩页：`score / total_score`、选择 / 主观分、按题型 / 考点、与近十年对照、用时、失分题（含答案）、待批、观察、行为。
- 作答观察（`bank/observations.py`）：每题 `view_ms`、`first_input_ms`、`input_ms`、`edits`、改答轨迹、切走次数、草稿用量；列表裁剪到最近 100 / 200 条。交卷后可让模型写一段观察，存进 `exams.observation`，并在记忆开启时追加 `kind=habit` 记忆。
- Word 导出（`bank/export.py`）：试卷 + 答题卡 +（`?answers=1`）答案页；公式按 LaTeX 原文；图片坏图跳过。PDF 由前端打印生成。

## 用户系统与数据隔离

- 账号主键是归一化（去空白、小写）邮箱；密码用 PBKDF2-SHA256（随机盐）存摘要，登录 / 注册失败不区分「邮箱不存在」和「密码错」。
- 注册必填：邮箱、密码、图形验证码（大小写不敏感、一次有效、5 分钟过期）、昵称、头像；头像只能选 `backend/src/asktolearn/static/avatars/` 里的 PNG。数据库 `users` 只存头像文件名，前端从后端 `/avatars/<文件名>` 加载。
- 图形验证码用 `captcha`（Pillow）生成，不自己画字。Redis 是必需组件（默认 `ASKTOLEARN_REDIS_URL=redis://127.0.0.1:6379/0`，仪表盘与 Docker 镜像都会启动 Redis）：验证码（5 分钟过期）和登录会话（30 天过期）都存 Redis，键为 `asktolearn:captcha:*` / `asktolearn:session:*`（会话键存令牌 SHA-256）；Redis 连不上返回 503，不回退到 SQLite。
- `users.db` 只存账号：`users(email PK, password_hash, nickname, avatar, created_at)`。修改密码 `POST /auth/change-password` 校验当前密码后更新 PBKDF2 摘要（新密码至少 8 位、不能与当前密码相同）。
- 请求级 `services/user_context.py` 的 ContextVar 携带 `user_key(email) = sha256(email)[:32]`：记忆 / 学习 / 计划 / 问卷 / 分析库放在 `data/users/<user_key>/memory.db`，摘要放在 `data/users/<user_key>/compaction.db`（`Database` 用 `ScopedPath` 每次连接解析）；题库仍共享题目，但 `attempts`、`exams`、`question_marks` 按 `owner = user_key` 隔离，旧数据归空所有者。
- 前端登录后 `lib/session.ts` 保存 `{token, user}` 到 localStorage 并设置 `userScope`；会话、画板、资料库 IndexedDB 库名和草稿 / 老师记忆 / 折叠状态等 localStorage 键追加账号作用域，同一台设备换账号不串数据。退出登录调用 `/auth/logout` 并清本地会话，接口返回 401 时自动退回登录页。
- 头像选择页与登录 / 注册页在 `components/AuthView.tsx`（`styles/auth.css`），全部请求写死去 `https://yoswitassistant.mob-mob.com/`，不提供自定义后端连接或令牌输入。个人资料、设置顶部卡和侧栏底部显示昵称、邮箱和后端头像；头像菜单 / 设置页有「退出登录」；设置 →「修改密码」可改自己的登录密码。

## 配置页与运行时配置

- 两层配置：环境变量 / `.env` 是基线；配置页保存时把可编辑项整份写入 `ASKTOLEARN_CONFIG_FILE`（默认 `data/config.json`），启动时叠加。删掉文件即回到 `.env`。
- 可编辑项见 `runtime.py` 的 `VALUE_FIELDS` / `SECRET_FIELDS`：LLM、STT、TTS、联网、嵌入、压缩、记忆开关与上限。
- 只能用环境变量：监听地址 / 端口、`admin_username` / `admin_password`、CORS、体积上限、`memory_path`、`compaction_path`、`users_path`、`redis_url`。
- 保存流程：先在候选设置上完整校验并构建 `Services`（失败 422，运行中不变），再原子写文件（尽量 0600），最后替换 `app.state.services`；请求一律经 `api/deps.py` 的 `get_services` 取，不缓存。
- 密钥只写不读：`GET /admin/api/config` 只返回是否已设置；保存时省略 = 保持，空串 = 清除。
- “测试”按钮用页面上未保存的值，且只采用被测服务那一组设置。
- `/admin` 页面本身是静态文件，严格 CSP，用 `textContent` 展示返回内容。`/admin` 用环境变量里的后台账号密码登录，`/admin/api/login` 换取后台令牌，`/admin/api/*` 校验该令牌并挡跨站请求。
- 配置页按组导航（概览 / 模型与回答 / 语音 / 题库 / 语义检索 / 记忆与学习 / 服务与环境），字段始终在 DOM 里，保存整份提交。

## 前端

### 界面与设计

- 颜色 / 文字层级 / 圆角 / 间距 / 阴影 / 动效 tokens 在 `App.css`，新样式从这里取变量。详细规则见 `docs/DESIGN.md`。
- 深色模式跟随系统 / 浅色 / 深色，`hooks/useDarkMode` 算最终明暗，antd 用 `darkAlgorithm`，`<html data-theme>` 同步。
- 未登录时先显示登录 / 注册页（`AuthView`）：登录只填邮箱密码；注册有邮箱、密码、确认密码、昵称、后端头像网格和图形验证码（点图片刷新）；没有自定义连接设置。登录后进入工作区；头像菜单和设置页可退出登录，设置里可修改密码。
- 设置页是 iOS 分组列表（`SettingsView` + `styles/settings.css`），宽窗口两栏、窄窗口列表 → 详情；偏好改动即时写本地，账号区提供「修改密码」「退出登录」。`settings.css` 在 `App.tsx` 顶部加载，保证侧栏头像和个人资料行首次渲染就有样式。
- 个人资料页（`ProfilePage` + `components/profile/`）：画像、学习分析、问卷入口、AI 记忆、错题 / 笔记本 / 答题记录 / 试卷历史。
- 学习面板（`LearningPanel`）三个页签：学情 / 错题本 / 计划，数据全部来自后端。
- 浮层状态集中在 `hooks/useOverlays.ts`（互斥、Esc 次序、关闭后焦点）；面板 / 问卷 / 子会话各自处理 Esc。
- 触屏上隐藏 Tooltip、控件 44pt；`pointer: coarse` 时消息区禁用原生选区，改用自绘选区手柄（`useSelectionQuote` + `touchQuote`）。

### 渲染

- `components/Markdown.tsx` 用 `markstream-react`；`final` 在流式中为 false、结束后为 true；`htmlPolicy="escape"`。
- 显式引入 `markstream-react/index.css` 和 `katex/dist/katex.min.css`。
- 代码块 / Mermaid 用 `setCustomComponents` 换成 x 的 `CodeHighlighter`（`prismLightMode={false}`）和懒加载的 `Mermaid`；围栏没写语言当纯文本。
- markstream 根节点的 `content-visibility: auto` 已在 `App.css` 覆盖。
- 生成式界面（`components/GenerativeUI.tsx`、`lib/openui/`）：模型在回答里写 ```openui 围栏（openui-lang，[OpenUI](https://github.com/thesysdev/openui)），`Markdown.tsx` 的 `CodeBlock` 认出围栏后用懒加载的 `GenerativeRenderer`（约 1.1MB 单独分包）渲染；流式中未写完显示“正在生成界面”，写完仍画不出或渲染报错就退回成代码块。
  - 组件库是 thesys 的 [`@openuidev/intelligent-ui-library`](https://github.com/thesysdev/open-intelligent-ui)（版式、文字、公式、表单控件、图表、表格、翻转卡、SVG 绘图和 59 个 `@函数`），`lib/openui/library.ts` 在它的基础上用 `extend` 去掉不放行的组件：YouTube（内嵌第三方播放器）、Timer / DatePicker / Code（按钮文字是写死的英文，也不是答疑常用的）。`Image`（`lib/openui/image.ts` 用 `components.override` 换掉库的一份：只渲染这条回答的工具结果里出现过的地址，别的地址不发请求）和 `HtmlView`（canvas 动画、模拟；库用 `sandbox="allow-scripts"` 的 iframe 加页内 CSP 隔离，拿不到本应用的令牌和存储，`GenerativeUI.test.tsx` 检查这个属性）是放行的。范例、规则和中文约定也写在那里；给模型的组件参考由它生成成 `backend/src/asktolearn/agents/openui_lang.txt`，前端测试用文件快照保证两边一致，改了组件库要 `pnpm exec vitest run src/lib/openui -u` 重新生成并提交。`lib/openui/math.ts` 补 `@Sin` / `@Cos` / `@Tan` / `@Atan` / `@Exp` / `@Ln`（库自带 `@Range` / `@Pow` / `@Sqrt` 等），主题变量映射在 `lib/openui/theme.ts`。
  - 动作只走 `lib/openui/actions.ts`：`@ToAssistant` 把那句话当作学生的下一条提问（经 `GenerativeActionsProvider` 回到 `onStart`，表单内会带上字段值，最多 400 字），`@OpenUrl` 只放行 https 并交给系统浏览器；模型拿不到任何别的界面动作。
  - 复制 / 收藏 / 朗读 / 追问建议用的正文先经 `stripGenerativeUi` 去掉围栏。注意 openui-lang 的字符串按 JSON 解析：公式写在 `Math("…")`（行内 `Math("…", true)`）里，LaTeX 反斜杠要写两次。组件库内置的少量英文（`Flashcard` 的“Tap to flip”、`Select` 的“Choose…”）靠规则要求模型传中文提示。触屏上控件按 `--row-min`（44pt）放大。

### 外壳与会话

- 每个会话一个 `ChatView`，`useChat` 的 `id` 就是会话 id；换会话必须换 id，继续旧会话沿用同一个 id（后端据此派生会话头）。
- 历史存本机 IndexedDB（`lib/history.ts`）：`conversations` 存元数据、`contents` 存消息；子会话只存分叉之后的消息，`load` 时接上父会话前缀；思考过程不存；不做自动清理。
- 侧栏在所有宽度都是左侧抽屉，默认收起，由顶栏菜单按钮打开；按学科 → 考点折叠分组（`lib/conversationGroups.ts`），分类由 `/classify` 在第一次保存后后台做；补分类一次一个、窗口不可见不发；没有分类就退回平铺。
- 搜索（标题 + 正文，快照高亮）：默认只在新对话旁边显示搜索按钮，点开才出现输入框，同时新对话收成「+」；关闭搜索清空关键词。结果按主会话归并。有正文命中时会定位到首条匹配的提问或回答，命中子会话时会一起打开。另有置顶、分页（每页 20）、图片编辑（旋转 / 裁剪）。
- 输入框草稿（`lib/drafts.ts`）只存本机，停手 500ms 或切走时写入，最多保留最近 30 天的 50 条，每条文字最多 20000 字。未发送过消息的新对话在会话列表上方提供草稿入口，恢复输入文字及随草稿保存的引用，不恢复图片。单独删除草稿需要确认，清空本机全部会话会一并清空草稿。
- 子会话（BTW）：只继承主会话到开草稿那一刻的消息（`contextCount`），第一次提问保存才建记录；不显示欢迎语，不进侧栏分组。
- 回答操作栏：复制 / 重新生成 / 朗读 / 收藏；最后一条带“加入复习”。五个按钮统一 30×28 的圆角描边样式；收藏成功后仍可再点（后端按同会话同文字去重）。追问建议（AI 生成，输入框上方一行，三条方向错开：追问细节 / 要例子或换讲法 / 请你出题练习）、就地编辑最后一条提问。
- 只有正文（`.markdown`、用户提问、Word/PDF 文本层、输入框）可以长按选中；按钮、追问建议、会话标题和侧栏入口全局 `user-select: none`。触屏自绘选区也只允许从正文开始。
- 流式输出时滚轮上滚、手指下拉或 `scrollTop` 变小会立即停止自动贴底；只有回到距底部 8px 内才恢复跟随，避免边生成边把用户拽回底部。
- 常驻导航提供对话、学习、真题、笔记、资料与设置。宽度达到 950px 时导航在左侧，其余窗口在底部。切换页面时保留主会话与输入，设置和个人资料仍使用独立面板。
- 错误条：保留已生成正文，给“重试 / 关闭”；断网优先提示，恢复自动消失。
- 贴底滚动用 `stickRef`：用户上翻不强制滚到底；离开底部显示“回到最新”，有新内容带条数 / 小圆点。

### 题库与考试界面

- 常驻导航中的「真题」包含练习、试卷、模拟考和规律四个页签。1100px 以下铺满工作区，宽窗口可切换为右侧面板。公用组件包括 `Loading`、`BottomSheet`、`ChipGroup` 和 `NumberStrip`。
- 只读缓存 `lib/bankCache.ts`：5 分钟 TTL，同 key 并发共享；只缓存只读接口，作答 / 批改 / 考试 / 搜索不缓存；失败不缓存。
- 练习：科目 + 搜索 + 年份 / 题型 / 考点筛选；有嵌入时走 `/bank/search`，否则 `/bank/questions?q=`；408 考点按章分组。
- 试卷：按年取整卷拆成一页一题；完形 / Part B 成组作答，材料里的 `{{n}}` 标成空位。
- 题图必须带令牌用 `fetch` 取 blob（`AssetCache`）。
- 草稿纸（`DraftBoard`）：按卷 / 练习分别保存笔迹，翻页不丢；考场草稿是另一份 `ExamBoard`，自己管截图和时长。
- 英语阅读宽屏两栏（容器查询 760px）、窄屏“去答题 / 看文章”切换。
- 考场：全屏浮层、倒计时、800ms 防抖保存、切题 flush、软键盘时作答框排到顶部（`pointer: coarse`）。
- 成绩页分页（总览 / 分析 / 失分题 / 观察），一次只渲染当前页；更多菜单：打印、导出 Word、再考、删除。
- 快捷提问（`QuickChat`）：一次性小对话，不写历史；全屏时才进主界面。成绩页的“问 AI”带考试 id，可返回成绩。真题里“问问 AI”会把题干、选项、材料和附加题图一起取成 `File` 随第一条消息发出；快捷提问独立于真题面板，关闭后回到题目或成绩。
- 导出 Word：浏览器 `<a download>`，Tauri 走保存对话框 + 写文件并核对大小；iOS 写入无效时退回应用文档目录。
- 打印：`ExamPrint` 用 portal 生成隐藏视图，800ms 后 `requestPrint`；弹不出系统打印就提示并改为导出 Word。

### 画板、阅读器、选区

- 「资料」和顶栏「文件」共用本机 IndexedDB 资料库。文件与索引分开保存，支持搜索、置顶、移除和继续阅读。按文件内容去重，改名后重复导入沿用首次保存的名称和进度。保存失败时仍可临时阅读。
- PDF 可上下翻页、输入页码跳转和恢复页码。DOCX 按滚动比例恢复。收藏 PDF 文字会记录选区起始页，点击笔记来源即可跳回。换设备或移除文件后，需重新导入同一份文件才能回跳。
- 画板：笔迹坐标以画板宽度为单位，存独立 IndexedDB（一个会话一块），带版本迁移；支持竖向滚动、全屏、橡皮、框选、撤销 / 重做（栈不存盘）、压力（仅触控笔）。
- 指针手势规则在 `lib/boardGesture.ts` 的纯 reducer；iPad 上笔尖快速离屏换笔画丢事件是 WebKit 217430，靠 `useStylusGuard` 在画布上给笔的 `touchstart` / `touchmove` 做非 passive `preventDefault`；reducer 的晚到 / 缺 up 规则保留作防御。
- 画板按钮用 `usePress`“按下就生效”（iPad 上第一次点击常被吞）；`pointerup` 执行、后续 `click` 丢掉。
- 画板自动附带（指纹变化才附）、画板旁观（静止 15 秒、间隔 60 秒，可调）、框选开子会话、全屏“问 AI”。
- 文件阅读器：PDF 用 `pdfjs-dist` 懒渲染 + 懒加载 CMap（`pdfjsData.ts` 把 `cmaps/`、`standard_fonts/` 放到 `/pdfjs/`），Word 用 mammoth，图片用 object URL；框选用原图 / 重新渲染 PDF 页。阅读器 `key` 是打开次数，不是文件名。
- 选中文字 → 复制 / 没懂 / 朗读 / 引用 / 子引用；「没懂」直接引用选中文字提问，只讲这一段。触屏用手柄，桌面用原生选区；公式转回 TeX。

### 录音、朗读、图片

- 录音在浏览器解码重采样成 16 kHz 单声道 WAV，POST 到 `/stt`（`audio/*`），结果填入输入框不自动发送；录音前先停朗读。
- 朗读：分句（`SpeechStream`）→ 清洗 → 公式转中文（`texToSpeech`）→ 逐句请求 `/tts`，WebAudio 排队播放，WSOLA 变速不变调；每句 ≤100 字。
- `AudioContext` 每个会话复用一个，在用户手势里 `prime()`。
- 图片：长边 1600、JPEG，一次最多 4 张，只收 data URI；`llm_vision=false` 时拒绝带图请求；`/chat` 上限 32 MiB。

### iOS / iPad 适配

- `viewport-fit=cover`、禁止缩放、`body` 固定不滚；`useViewportFit` 区分三种情况：
  - 视口同高：铺满。
  - 软键盘（>120px）：`--vv-top=0`，`--vv-height = 可见高度 + 平移量`，`data-keyboard=open` 让 `--safe-bottom` 归零；不要跟着 `offsetTop` 往下挪（iOS 26 会推两次）。
  - 系统输入辅助条（只占底部几十像素）：不缩外壳，把这截写进 `--safe-bottom`，只让底部控件让开。
- 整屏浮层用 `--vv-top-safe` / `--vv-height-safe`，不直接读 `--vv-top` / `--vv-height`（iPadOS 26 窗口按钮浮在左上角、不计安全区）。
- 会话历史从左侧抽屉打开。软键盘弹出时收起底部导航。950px 起画板可以停靠右侧，对话顶栏和输入区同时让位。窄窗口的画板全屏显示。
- 触控：`pointer: coarse` 时 antd 控件 44 / 36，图标按钮 ≥40；画板整块不可选中。
- 辅助功能：动态字体（`--type-scale`）、`prefers-reduced-motion` / `contrast` / `transparency` 回退；不在运行时切换 antd `motion` token。
- iPad 打包：`.github/workflows/ios-ipa.yml` 在 macOS runner（固定 `macos-26`）上生成未签名 IPA（手动、推 `main` 或推 `v*` 标签都会触发），装机自己签名。`Info.ios.plist` 写麦克风 / 相机 / 相册用途并允许 HTTP。窗口控制样式在 `src-tauri/src/lib.rs` 用 `objc2` 改成 `unified`。
- 以上 iOS 部分大多只在 Windows 上验证了编译和前端测试，真机行为要在 iPad 上看。

### 性能

- 回答气泡 `content-visibility: auto`，看不见的不排版；它和 markstream 根节点的覆盖是两回事。
- 滚动监听用 rAF 合并；画板全量重画按笔画包围盒剔除视口外，边写边画走增量。
- Mermaid 和代码高亮组件首次遇到相应内容时加载，高亮资源尚未加载时直接显示代码文本。

## 安全与隐私

- 导入的原文件只留在当前设备。清除站点数据可能丢失资料和进度，请保留原件。收藏会将选段与来源写入后端笔记本。按摘录短练会先预览，确认开始后将最多 4000 字和来源发送给后端与配置的模型。生成报告后清空短练中的原始选段，题目、思路和报告仍会保留，可能包含原文片段。
- 未提交的选择、改答次数、提示级别与用时保存在本机。未提交的思路只保留在当前标签页的 `sessionStorage` 中，提交或删除成功后清理相应草稿。
- API Key 只在后端（环境变量、`config.json`、系统凭据）；`.env` 与 `backend/data/` 已 gitignore。
- 日志默认不记提问 / 回答全文。用户内容只发给配置内的服务。
- 题库素材接口要令牌，先拒绝绝对路径和 `..`，再限制在素材目录内。
- 生成式界面：模型写的脚本只能在 `HtmlView` 的沙箱 iframe 里跑（不给 `allow-same-origin`）；`Image` 的地址由 `lib/openui/image.ts` 按这条回答的工具结果过滤，没出现过的不渲染、不发请求，但 `HtmlView` 页内 CSP 仍允许 https 图片和 CDN 脚本，这条外发通道还在；不放开 YouTube；`@OpenUrl` 只放行 https；模型只能经 `@ToAssistant` 发起提问，不能直接执行界面动作。
- 桌面端拦掉 WebView 右键菜单，但输入框保留；外链交给系统浏览器（`lib/links.ts`）。
- iPad 上不能跑 Python / sidecar，只能连远程后端；桌面端 sidecar 只监听 `127.0.0.1`、随机端口、启动生成令牌传给前端。
- 后端数据接口必须有用户登录会话，后台必须有环境变量后台登录，跨站请求会被挡；暴露到公网要配 HTTPS。

## 测试覆盖

- 后端 `pytest`（异步用 `pytest-asyncio` / `anyio`），默认不调真实模型；STT / TTS 用假实现，OpenAI 客户端用 `httpx.MockTransport` 单测。
- `tests/conftest.py` 清掉 `ASKTOLEARN_*` 并把工作目录切到临时目录；`/admin/api` 用 `TestClient(app, "http://localhost")`。
- 主要测试文件：`test_bank_js` / `test_bank_importers` / `test_bank_api` / `test_bank_topics` / `test_bank_grade` / `test_bank_exams` / `test_embeddings` / `test_fsrs` / `test_prompts` / `test_quiz_chat` / `test_action_suggestions`；前端 `boardGesture` / `useOverlays` / `ChatView` / `MessageList` / `visualZoom` / `lib/openui`（含组件参考的文件快照）等。
- 验证流式 / 图片 / 语音用仓库外的假 OpenAI 兼容服务（SSE、transcriptions、speech），用环境变量把后端指过去。
- 验证配置页用无头 Edge 截图 + `page.evaluate` 驱动。
- 验证 Tauri 窗口：启动 exe 前设 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`，用 CDP 驱动。

## 待定事项

做相关工作前先和用户确认：

- 思考强度默认值（深度 vs 首字延迟，要用真实题目试）。
- 是否需要备用模型（V4.1 Flash 不可用时回退）。
- 是否引入决策模型 Clef-flash（SystemOne，需另起服务；倾向第一版不加）。
- TTS 音色、克隆音频授权、语速 / 情绪标签、STT 是否固定语言。
- iPad 后端部署方式（局域网 / 云端）、是否上 HTTPS。
- 数据库迁移工具、sidecar 体积与启动速度。
- 记忆开关是否放进设置页、压缩是否对用户可见。
- 登录会话的安全存储（现在 localStorage，iPad 需要钥匙串）。
- Tauri CSP（现在是 `null`，接 sidecar 时收紧）。
