# AskToLearn

帮助用户（以考研学生为主）随时提问、获得 AI 解答的学习软件。用户可以用文字、语音或图片（题目照片）提问，AI 流式回答，并可用语音朗读回答。

## 当前状态

- 路线：先做 **Windows 桌面端**，之后做 **iPad 端**。iPad 端在桌面端稳定前不开始，但设计上必须为它留好接口（见"iPad 约束"）。
- 已完成：后端和前端脚手架；文字提问 → 流式回答（含 markstream-react 的 Markdown、代码块和 LaTeX 公式渲染）的完整链路；后端访问令牌；前端可配置后端地址；图片提问（选择 / 粘贴，客户端压缩）；语音输入（录音 → 后端 `/stt` → 填入输入框）；回答朗读（边生成边分句合成，`/tts` 流式返回 WAV 分块）；联网搜索和网页抓取（配置页里开关，回答下面显示来源）；输入框里按条调整思考强度（`/chat` 请求体带 `thinking`，只有 deepseek 方言支持）；`/capabilities` 让前端只显示后端已配置的功能；后端配置页 `/admin`（在浏览器里改配置、测试连通性，保存即热更新）；长期记忆（默认关闭，模型用 `remember` 工具记、每轮把最近 20 条 / 1k 字注入提示词，`/memory` 可以查看和删）；长对话压缩（默认关闭，`/chat` 之前把较早的轮次摘要成一段「前情提要」，按对话滚动更新，失败就原样发送）；教学工具：出题卡、询问卡、看画板、沙箱里的可视化图形，以及作答记录、掌握度复习（FSRS）、学生画像和 `client_context`（见"教学工具与外部工具协议"）；阶段三：错题本、笔记本、学习计划、讲解细度、思维导图、语音概览、附带画板与画板旁观。
- 已完成（界面）：用 antd 6 + `@ant-design/x` 2 重做前端——会话侧栏与历史会话（存本机 IndexedDB，新对话、我的学习、笔记本、设置和个人资料入口都在侧栏里）、设置页（iOS 风格分组列表）、思考过程可展开查看（设置里可关）、回答按模型输出的顺序分块（思考 / 工具链 / 来源 / 正文，来源带站点图标）、工具调用用 `ThoughtChain` 展示、选中文字的操作条（复制 / 朗读 / 引用 / 子引用）、子引用（BTW：先开草稿，提问后才在回答末尾以小气泡挂回去，可放大铺满窗口再返回主会话）、画板（侧边 / 全屏手写板，可竖向滚动；笔迹按会话存本机；输入框「画板」把整块发给模型，框选一块可以单独开子会话）、文件阅读器（顶栏「文件」打开 PDF / Word(.docx) / 图片，选中文字或框选一块开子会话）、代码块高亮、Mermaid 图表、浅色/深色（默认跟随系统）；朗读边生成边读，公式转成中文念，播放速度可调（变速不变调）。
- 已完成（界面，阶段五）：设置重做成 iOS「设置」式的分组列表（宽窗口居中两栏、窄窗口列表 → 详情推入；侧栏底部最上面是个人资料行）；个人资料页（画像、学习分析、问卷入口、AI 的记忆、复查回看）；首次问卷（全屏，首启自动弹、随时可「以后再说」）、问卷编辑（分科生成 / 重新生成 / 跳过整科 / 重新作答）和答题记录页；试卷历史已经接上模拟考试（列表、状态、分数，点开继续考或看成绩）。
- 已完成（界面，iOS 设计语言）：把界面统一到一套 iOS 的系统语言——`App.css` 顶部的 tokens（系统色、文字层级、圆角 10/12/16/22、4 基数间距、阴影、两条缓动曲线与时长）、分组 inset 列表（细线从内容左缘开始）、窄窗口大标题、面板 / 抽屉 / 设置的层级与返回关系、44pt 命中与按下反馈（hover 全部加 `(hover: hover) and (pointer: fine)` 门禁）、只在控件层用材质、`prefers-reduced-motion` / `prefers-reduced-transparency` / `prefers-contrast` 的回退。规则和「新增界面怎么沿用」写在 `docs/DESIGN.md`；这一轮改的是外壳、侧栏、消息与输入条、设置、个人资料、学习 / 笔记本 / 真题抽屉头部、成绩页，**没有改任何业务逻辑**（题库练习、考场、画板行为不变）。
- 已完成（题库 4a）：政治 / 数学二 / 英语二 / 408 的历年真题已经能导入独立题库（`python -m asktolearn.bank.cli import`），有试卷 / 题目 / 统计 / 作答判分 / 校对接口和配置页的题库区（见"历年真题题库"）。真题的 AI 工具（`search_questions`、`exam_stats`、`ask_bank_question`）已经接进 Agent（见"教学工具与外部工具协议"），前端「真题」入口、练习页、模拟考和命题规律页已经做好（见"真题题库前端"）。
- 已完成（主观题批改 4c）：`POST /bank/grade` 把参考答案拆成采分点清单（首次生成后缓存、管理员可改或重新生成），模型只逐点判命中程度、分数由服务端换算，结果写进作答存档并折算成掌握度（见"主观题批改"）。前端在练习 / 试卷页的文本题下方接了「AI 批改」：文字或答案图片、采分点得分表、第一处错因、批注框叠加在答案图片上，见"主观题批改界面"。
- 已完成（模拟考试 4d）：整份真题卷和按近年结构从题库拼的仿真卷、考场（保存续考、倒计时、交卷前不泄露答案）、选择题服务端判分、主观题逐题批改、成绩分析、Word 导出（见"模拟考试"），前端考场、成绩页、打印与导出见"模拟考试界面"。
- 已完成（语义检索 4e）：题库的题可以用云端 OpenAI 兼容嵌入接口算向量，学生用一句话描述题意时按意思找题，和关键词结果用 RRF 合并；没配嵌入或嵌入服务出错时退回纯关键词。见「语义检索」。
- 已完成（计划进度）：学习计划分日计划（某天要做的）和月计划（这个月的阶段目标），每项有 0–100 的进度、AI 写的评价和建议；学生可以在计划页拖进度、勾完成、加月目标，AI 用 `set_plan` 排、`get_plan` 查、`update_plan_item` 推进度写评价（见「学习计划」和「我的学习」）。
- 已完成（AI 主动建议，阶段五）：模型多了 `propose_action`，能建议打开我的学习 / 计划 / 真题 / 笔记本 / 个人资料 / 设置，或开始复习 / 出题 / 新会话；前端渲染成建议卡，学生点「好」才由界面过去，不执行任意脚本。见「AI 建议与受控动作」。
- 计划中（范围和数据源结论见 `docs/TODO.md` 第六、七节）：题库的 RAG（检索到题后把原文片段拼进提示词，4e 只做了检索）。题库原始数据和盘点报告放仓库外，**不进仓库**，只存后端数据目录。
- 已完成（体验补强，2026-12-02）：聊天回答的操作栏（复制 / 重新生成 / 收藏 / 朗读，最后一条回答还能「加入复习」）、三个一键追问、最后一条提问就地编辑重发、错误条的「重试 / 关闭」与断网提示、思考和等待的用时；侧栏会话搜索与置顶、每个会话独立的输入框草稿、图片旋转裁剪；真题考点同义归并、题目「收藏 / 不确定」标记、按掌握度挑题（`GET /bank/recommend` 与 `pick_weak_questions`）、练习 / 试卷页的草稿纸、英语阅读的宽屏两栏与窄屏一键切换；欢迎页的「今天计划」卡和「做一套模拟考」起手；快捷提问可拖动、可最小化、带题目上下文卡；回答结束后按上下文和画像猜 3 个点得出具体对象的短追问（如「什么是洛必达法则」），在输入框上方排成一行气泡（可点即发，设置里能关）。
- 未完成：Harness 的 Guardrails 与 Planning、sidecar 打包（目前桌面端需要手动先启动后端）、令牌的安全存储（目前存在前端 localStorage）。
- 已决定：LLM 用 OpenCode Go（用户订阅）上的 DeepSeek V4.1 Flash，**思考不关闭**；厂商和模型只在后端配置；iPad 端只填后端地址；STT / TTS 用远程部署的 OpenAI 兼容服务（mlx-audio，地址在部署时用环境变量或配置页填，形如 `http://<语音服务器>:<端口>/v1`）：STT 是 `mlx-community/Qwen3-ASR-1.7B-8bit`，TTS 是 `mlx-community/fish-audio-drama-3-4bit`（用参考音频克隆音色）。
- 默认模型是离线的 `test`：返回固定文本，用来调试界面。连接真实模型和语音服务在配置页 `/admin` 里填，或见 `backend/.env.example`。STT / TTS 已写入 `backend/data/config.json`，LLM 的 API Key 还没填。
- **语音服务器**：开发机（开着 Mihomo TUN + fake-ip）连不上它，但部署好的后端连得上。2026-12-01 对已部署的后端实测：TTS（带声音克隆参数）返回 44.1 kHz 单声道 WAV，把这段 WAV 回灌 STT 得到原句，往返一致。开发机上要测语音，连已部署的后端，或用假服务。
- 如果文档和实际代码不一致，以代码为准，并同步更新本文件。

## 技术栈

| 层 | 选型 | 说明 |
|---|---|---|
| AI 层 | `pydantic-ai`（V2） + 选择性使用 `pydantic-ai-harness` | 见"AI 层约定" |
| 后端 | Python >=3.11（本机 3.14.8）、FastAPI、`uv`、`httpx` | HTTP/SSE 服务，管理 AI、转发 STT/TTS、存储 |
| 前端 | Tauri 2 + Vite + TypeScript + React，`pnpm` | 用 AI SDK 的 `useChat` 对接后端 |
| 前端组件库 | `antd` 6 + `@ant-design/x` 2 | 用户选定；布局用 antd，消息/输入/会话/欢迎页用 x，见"前端界面约定" |
| Markdown 渲染 | `markstream-react`（用户指定）+ `katex` + `stream-diffs`；代码块和图表用 `@ant-design/x` 的 `CodeHighlighter`（`react-syntax-highlighter`）和 `Mermaid` | 见"前端渲染约定" |
| 桌面打包 | Tauri sidecar：后端用 PyInstaller 打成可执行文件，由 Tauri 启动 | iPad 上不可用，见下 |
| 存储 | SQLite（学习记录、长期记忆、摘要、历年真题题库；对话历史在前端 IndexedDB） | 见"历年真题题库" |

## 架构

```
前端 (Tauri WebView / iPad)
   │  文字 + 图片(data URI) / 录音(16 kHz WAV)   ▲  流式文本 (Vercel AI Data Stream) / TTS 音频
   ▼                                              │
FastAPI 后端
   ├─ /chat          → pydantic-ai Agent（流式输出，支持图片；请求体可带 thinking 覆盖这一条的思考强度、client_context 告诉模型画板和正在读的文件；出题、询问学生、看画板由前端执行）→ 配置的 LLM
   ├─ /stt           → 转发到 OpenAI 兼容的 /audio/transcriptions（如 mlx-audio + Qwen3-ASR）
   ├─ /tts           → 转发到 OpenAI 兼容的 /audio/speech（如 mlx-audio + Qwen3-TTS），流式透传音频
   ├─ /capabilities  → {vision, stt, tts, thinking, learning, quiz, visual, board_view, ask_student, board_glance, bank, embedding, suggest}，前端据此显示或隐藏按钮
   ├─ /board/glance  → 画板旁观：收一张画板图，用同一个模型做一次无工具、无记忆的单轮判断，有明显错误才回一句，否则 `{note: null}`
   ├─ /classify      → 会话学科分类：一条提问 → `{subject, topic, confidence, source}`（政治 / 数学二 / 英语二 / 408 / 其他），模型优先、失败退回关键词启发式，8 秒超时，不存库
   ├─ /suggest       → 追问建议：最近几轮对话 + 画像 / 薄弱点 → `{questions}`（最多 3 条、每条 ≤18 字、点得出具体对象），无工具、最低思考档、10 秒超时，失败 503、前端静默
   ├─ /bank          → 历年真题：试卷、题目、统计、作答判分、主观题批改与评分表、模拟考试（组卷 / 考场 / 交卷 / 批改 / 成绩 / Word 导出）、校对、素材图片、关键词 + 语义混合检索（`/bank/search`，建索引在 `/bank/embeddings/*`）；库由导入命令建立，没导入时返回 404
   ├─ /admin         → 配置页（静态页面）+ /admin/api（读、保存、测试配置），保存后热更新，不重启
   └─ 存储           → SQLite：记忆与学习库、摘要库、题库（各自文件）
```

- 数据流：语音 → `/stt` 得到文字 → 填入输入框，用户确认后走和文字输入同一条 `/chat` 路径。TTS 是回答之后的可选步骤，不影响回答本身。
- 用"STT → LLM → TTS"分段方案。不使用 Pydantic AI 的 realtime（语音到语音）能力，除非明确要做连续实时语音对话。
- 回答流式输出，前端把回答清洗、按句切分后逐句请求 `/tts`；每句的音频也是边合成边到，前端用 WebAudio 排队播放，降低首句延迟。
- 客户端只认识后端：LLM、STT、TTS 的厂商、模型、密钥都只在后端配置（配置页或 `backend/.env`）。

## 目录结构

带"（计划）"的目录还不存在。

```
AskToLearn/
├─ AGENTS.md
├─ backend/
│  ├─ pyproject.toml
│  ├─ Dockerfile         # 后端镜像，见"Docker 部署"
│  ├─ .dockerignore
│  ├─ .env.example
│  ├─ src/asktolearn/
│  │  ├─ app.py          # FastAPI 应用工厂 create_app()
│  │  ├─ config.py       # 配置（pydantic-settings，环境变量前缀 ASKTOLEARN_）
│  │  ├─ runtime.py      # Services（可热更新的 agent/stt/tts 集合）、配置文件读写、设置叠加与校验
│  │  ├─ __main__.py     # `uv run asktolearn` 入口
│  │  ├─ static/         # 配置页的 admin.html / admin.css / admin.js（原生 JS，无构建步骤）
│  │  ├─ api/            # 路由：chat（含图片校验、按需压缩历史）、speech（/stt /tts）、memory（长期记忆的增删改查）、learning（掌握度与画像）、notebook（笔记本）、plan（学习计划）、bank（历年真题）、bank_exams（模拟考试）、capabilities、health、admin（配置页）、classify（会话学科分类）、suggest（追问建议），以及 auth（令牌）、deps
│  │  ├─ bank/           # 历年真题：schema.py 建表、models.py 题型与答案处理、store.py 查询/统计/校对写入与作答存档、embeddings.py 题目向量与关键词 + 语义混合检索、grading.py 主观题批改与评分表、exams.py 模拟考试组卷、exam_store.py 考试存储、observations.py 作答行为观察、export.py Word 导出、cli.py 导入与建索引命令、importers/ 四个来源的适配器、jsliteral.py 数学题库的 JS 字面量解析、report.py 导入报告、topics.py（考点同义归并与展示名）、recommend.py（按掌握度挑题）
│  │  ├─ agents/         # Pydantic AI Agent（tutor.py：建 Agent、模型构建、记忆与学习情况的注入；prompts.py：按主题拆开的提示词和按能力开关的拼装；tools.py：四个教学工具与记忆、画像工具；context.py：Agent 的类型和请求带来的环境信息；web.py：联网搜索 / 抓取网页）
│  │  ├─ services/       # speech.py：STT/TTS 的 Protocol 与 OpenAI 兼容实现；memory.py：SQLite 长期记忆；learning.py：知识点掌握度（FSRS 间隔复习）、错题本与学生画像，和记忆共用开关与库文件（门面，表按职责拆在 concepts.py / mistakes.py / answers.py / profile_store.py，时间工具在 learning_time.py）；fsrs.py：FSRS-5 纯函数；llm.py：一次性模型调用（quick_model_settings / session_id_for / run_once）；notebook.py：笔记本（收藏的回答片段）；plan.py：学习计划（日 / 月计划、进度、AI 的评价建议）与计划注入；exercises.py：出题和询问学生的输入输出模型、服务端判对错、作答记录、把工具输出转成模型读得懂的话；actions.py：AI 建议的动作白名单、入参模型与「接受 / 忽略」的措辞；compaction.py：长对话摘要压缩；summaries.py：压缩用的滚动摘要存储；conversation_topics.py：会话学科分类（关键词启发式 + 模型结构化输出）；suggest.py：追问建议的提示词、输入拼装与清理；database.py：SQLite store 共用的连接、建表与迁移
│  │  └─ storage/        # （计划）SQLite 访问
│  ├─ data/              # 运行时生成（已 gitignore）：config.json 是配置页保存的设置，含 API Key；bank.db / bank-assets / bank-report.json 是题库
│  └─ tests/
└─ frontend/
   ├─ src/
   │  ├─ App.tsx         # 外壳：主题与深色模式、侧栏/抽屉、设置与个人资料面板、会话切换（浮层的开关见 hooks/useOverlays）
   │  ├─ components/     # ChatView（单个会话：useChat、朗读、自动保存、自动续跑；ChatView.test.tsx 用桩 fetch 覆盖）、MessageList（Bubble / Welcome / Sources / ThoughtChain）、QuizCard（出题卡）、ActionSuggestionCard（AI 的建议卡：好 / 不用了，做过决定后收成一行记录）、AskStudentCard（停靠在输入框上方的询问卡）、Thinking（思考过程）、
   │  │                  # Composer（Sender：引用、图片、录音、画板）、ConversationPanel（会话列表与侧栏底部的个人资料行）、BoardPanel（手写画板，侧边 / 全屏、可滚动）与 BoardToolbar / BoardAskBar / BoardReference、FileViewer（PDF / Word / 图片阅读器）、PdfPages（PDF 懒渲染）、CropOverlay（框选）、SelectionToolbar（选区操作条）、SelectionHandles（触屏自选的两颗拖动圆点）、QuickChat（右下角的快捷提问浮窗）、VisualFrame（沙箱可视化）、LearningPanel（我的学习）、LearningControls（点击编辑、带确认的删除）、SettingsView 与 settings/（Sheet 面板外壳、Rows 分组行）、ProfilePage 与 profile/（Facts 画像、LearningAnalysis 学习分析、MemoryManager 记忆、AnswerHistory 答题记录、ExamHistory 试卷历史）、survey/（SurveyFlow 全屏问卷、SurveyField 五种题型）、NotebookPanel、BankPanel（真题抽屉与页签）/ BankQuestion / BankExamPanel（模拟考新建与历史）/ exam/（ExamRoom 考场、ExamBoard 草稿画板、ExamResult 成绩、ExamSession、ExamPrint 打印、BankGrade 批改入口、GradeReport 批改结果）/ BankStatsView / BankParts / BankCard、Markdown、
   │  │                  # AnswerActions（回答操作栏：复制 / 重新生成 / 朗读 / 收藏）、ReviewButton（加入复习）、TodayPlanCard（今天计划卡）、DraftBoard（真题草稿纸）、ImageEditor（图片旋转裁剪）、SuggestedQuestions（输入框上方的追问建议）
   │  ├─ hooks/          # useCapabilities、useSpeaker、useHistory、useChildSessions（主会话的子会话列表，切会话后丢弃上一个会话慢到的结果）、useBoardHistory、useBoardWatcher、usePress（画板按钮「按下就生效」）、useStableCallback（给 memo 组件稳定回调）、useSelectionQuote、useLearningSummary（到期数、起手按钮，以及侧栏资料行要的目标和倒计时）、useSurveyStatus（问卷填到哪一步，首启据此决定弹不弹问卷）、useOverlays（浮层状态机：面板 / 问卷 / 子会话 / 阅读器 / 画板 / 抽屉的开关、Esc 次序和关闭后的焦点）、useDarkMode（含 DarkModeContext）、useExamCountdown（考场倒计时，窗口隐藏时停）、useElapsedSeconds（等首字和思考的用时）、useOnline（断网提示）、useQuestionMarks（题目收藏 / 不确定标记）、useSuggestions（回答后的追问建议）
   │  ├─ styles/         # settings.css：设置与个人资料的分组列表、面板外壳、侧栏资料行；bank.css：真题面板与真题卡；bank-exam.css：批改、考场与打印；exam-result.css：成绩页（组件自己 import）
   │  └─ lib/            # backend.ts（地址、令牌、请求封装）、http.ts（所有 lib 共用的 `call` / `getJson` 请求底座）、chat.ts（useChat 的 transport 工厂 createTransport、client_context）、clientTools.ts（出题 / 询问 / 看画板的入参出参解析）、actions.ts（AI 建议：白名单校验 parseAction、planAction 把动作映射到界面入口）、api.ts（/stt /tts /capabilities）、survey.ts（问卷接口、题型整理 cleanAnswer / surveySubjects / progressOf、首启条件 shouldAutoOpen）、answers.ts（答题记录的读取与「再做一遍 / 问问 AI」的提问拼接）、
   │                     # learning.ts（学习与记忆接口、到期时间、复习开场白、起手按钮规则、个人资料卡摘要 profileCard）、insights.ts（/learning/insights 与 /learning/analysis、正确率和用时的显示规则）、bank.ts（真题接口与题型判断）、bankCache.ts（题库只读接口的 TTL 缓存与并发去重）、bankStats.ts（规律统计）、bankExam.ts（模拟考试接口、倒计时格式、题号摊平、批改循环）、saveFile.ts（把 Blob 交给用户存下来：浏览器 `<a download>`，Tauri 走保存对话框 + 写文件，失败抛中文错误）、print.ts（`requestPrint`：调系统打印并判断对话框有没有真的出来）、platform.ts（`inTauri` / `isIOSDevice` / `isTouchDevice`）、examBehavior.ts（考场每题的停留 / 首次作答 / 改答 / 画板记录器）、bankGrade.ts（批改接口、批注坐标换算、命中程度文案、问 AI 的提问拼接）、images.ts（压缩）、recorder.ts 与 wav.ts（录音 → 16 kHz WAV；流式解码 TTS 的 WAV 分块）、
   │                     # speechStream.ts / speech.ts / mathSpeech.ts（朗读分句、清洗、公式转中文）、player.ts 与 stretch.ts（WebAudio 排队播放、变速不变调）、
   │                     # messages.ts（按输出顺序把消息拆成 思考 / 工具 / 来源 / 正文 几块、取文字/图片）、history.ts（IndexedDB 历史与子会话、学科 / 考点分组字段）、classify.ts（`/classify` 分类请求，任何失败都返回 null）、conversationGroups.ts（侧栏的学科 / 考点分组与折叠状态）、fileId.ts（文件内容标识）、prefs.ts（偏好）、quote.ts（引用拼接）、selection.ts（选中文字 → 引用）、touchQuote.ts（触屏自选：从坐标找光标、按 Intl.Segmenter 的词边界对齐、两端拼 Range）、links.ts（桌面端外链走系统浏览器）、board.ts 与 boardStore.ts（画板笔迹的坐标、绘制、压力、包围盒、撤销栈与 IndexedDB 存储和格式迁移）、boardView.ts（滚动视口、滚轮 / 拖动换算、画布倍率与像素上限）、boardGesture.ts（指针手势的纯 reducer：落笔 / 补点、橡皮合并一步、框选、两指和单指滚动、取消半笔、掌压，见「画板」）、boardSave.ts（保存防抖与 flush）、boardReference.ts（全屏参照的题干）、fileViewer.ts（文件类型判断、框选裁剪）、pdf.ts（按需加载 pdf.js 与 worker、CMap 地址、canvas 倍率）、clipboard.ts（复制与退路）、visualDoc.ts（可视化的 srcdoc、CSP、主题变量、消息约定）、visualZoom.ts（可视化卡片与放大弹窗的内部缩放 / 平移：以焦点缩放、边界夹紧、双指捏合的纯函数）、duration.ts（用时文案）、followUps.ts（一键追问的常量与触发条件）、search.ts（会话搜索的匹配、片段和高亮）、drafts.ts（输入框草稿）、imageEdit.ts（图片旋转与裁剪的纯几何）、quickChat.ts（快捷浮窗的拖动夹紧与题目上下文解析）、ink.ts（画布笔迹：类型与 `drawStrokes`）、suggest.ts（追问建议的取消息、判断和请求）
   └─ src-tauri/         # Rust 壳（sidecar 配置：计划）；已注册插件 opener（外链）、dialog（保存对话框）、fs（写导出文件），权限见 capabilities/default.json（`dialog:allow-save`、`fs:allow-stat`、`fs:allow-write-file` 限 `$DOCUMENT/*`，用户在对话框里选的路径由插件运行时加进 scope）
```

## 开发环境

- 本机已有：Python 3.14.8、uv 0.12、Node 26、pnpm 11、git、Rust 1.100（MSVC 工具链）、Microsoft C++ Build Tools、WebView2。
- 新开的终端才能看到 Rust 的 PATH。已经打开的终端里找不到 `cargo` 时，重启终端，或先执行：
  `$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')`
- 构建 iPad 版需要 macOS + Xcode，Windows 上无法完成。
- Shell 是 Windows PowerShell 5.1：不支持 `&&`、`||`，用 `;` 串联并检查 `$LASTEXITCODE`。路径含空格或特殊字符时加引号。

## 命令

```powershell
# 后端（在 backend/ 下）
uv sync
uv run asktolearn                  # 启动服务，默认 http://127.0.0.1:8000；配置页在 /admin
uv run pytest
uv run ruff check .
uv run ruff format .
uv run pyright

# 导入历年真题（题库源目录在仓库外，只读；库和素材写进 backend/data/，已 gitignore）
uv run --no-sync python -m asktolearn.bank.cli import --root <qbank 目录> --since 2016
# 给题库建语义检索的索引（要先在配置页或环境变量里填好嵌入服务；--force 全部重嵌）
uv run --no-sync python -m asktolearn.bank.cli embed

# 前端（在 frontend/ 下）
pnpm install
pnpm tauri dev                     # 桌面窗口；需要后端已在运行
pnpm dev                           # 只启动网页版，在浏览器打开 http://localhost:1420
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

开发桌面端要开两个终端：一个跑后端，一个跑 `pnpm tauri dev`。首次 `pnpm tauri dev` 要编译 Rust 依赖，需要几分钟。

仓库根目录有两个双击启动的脚本（`.bat` 用 CRLF，见 `.gitattributes`）：

- `start-backend.bat`：在 `backend/` 里 `uv run asktolearn`，缺 `uv` 时提示。
- `start-frontend.bat`：检查 `pnpm` / `cargo`、1420 端口是否被占用，首次自动 `pnpm install --frozen-lockfile`，然后 `pnpm tauri dev`。

桌面端要先后打开这两个窗口（先后端，后前端）。

## Docker 部署

`backend/Dockerfile` 构建后端镜像，构建上下文是 `backend/`：

```bash
docker build -t asktolearn-backend backend
docker run -d --name asktolearn --restart unless-stopped -p 8000:8000 \
  -v asktolearn-data:/data \
  -e ASKTOLEARN_ACCESS_TOKEN="$TOKEN" \
  -e ASKTOLEARN_BANK_PATH=/data/bank.db \
  -e ASKTOLEARN_BANK_ASSETS=/data/bank-assets \
  -e ASKTOLEARN_BANK_REPORT=/data/bank-report.json \
  asktolearn-backend
```

### 题库导入（服务器，一键）

前提：镜像已从含 `asktolearn.bank.cli` 的 main 构建（`docker build -t asktolearn-backend backend`），qbank 压缩包已上传到服务器。

```bash
set -e
TOKEN='<访问令牌>'          # 不要把真实令牌写进仓库
ZIP=/home/qbank-upload.zip
QB=/home/qbank
VOL=asktolearn-data         # 用 docker inspect asktolearn --format '{{range .Mounts}}{{.Name}} {{.Destination}}{{println}}{{end}}' 确认

[ -f "$ZIP" ] || { echo "找不到 $ZIP"; exit 1; }

# 1) 解压：Windows 压缩包里的反斜杠换成 /，未标 UTF-8 的中文文件名按 UTF-8 解
python3 - <<'PY'
import os, shutil, zipfile
src, dst = "/home/qbank-upload.zip", "/home/qbank"
shutil.rmtree(dst, ignore_errors=True); os.makedirs(dst)
root = os.path.realpath(dst)
with zipfile.ZipFile(src) as z:
    for info in z.infolist():
        name = info.filename
        if not (info.flag_bits & 0x800):
            try: name = name.encode("cp437").decode("utf-8")
            except Exception: pass
        name = name.replace("\\", "/").lstrip("/")
        if not name or name.endswith("/"): continue
        target = os.path.join(dst, *name.split("/"))
        if not os.path.realpath(target).startswith(root + os.sep):
            raise SystemExit("压缩包里有越界路径：" + name)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with z.open(info) as s, open(target, "wb") as f: shutil.copyfileobj(s, f)
print("解压完成")
PY

# 2) 关键来源必须都在
test -f "$QB/Nishino0525Nanase__kaoyan-politics/dist/questions.json"
test -f "$QB/chiyunxian__408/data/questions.json"
test -f "$QB/2157yy__408/public/question-details.json"
test -d "$QB/LIziak112__structured-kaoyan-english/data/2026-2"
test -d "$QB/1deaaa__22408/历年408真题"
chmod -R a+rX "$QB"

# 3) 0 字节的 bank.db 是探针顺手建的空库，删掉；config.json 不动
docker stop asktolearn >/dev/null 2>&1 || true
docker run --rm -v "$VOL":/data asktolearn-backend sh -lc \
  'test -s /data/bank.db || rm -f /data/bank.db; ls -l /data'

# 4) 后台导入（终端断了也不影响），日志用 docker logs 看
docker rm -f bank-import >/dev/null 2>&1 || true
docker run -d --name bank-import --user 0 \
  -v "$VOL":/data -v "$QB":/qbank:ro asktolearn-backend \
  python -m asktolearn.bank.cli import --root /qbank --since 2016 \
  --out /data/bank.db --assets /data/bank-assets --report /data/bank-report.json
docker logs -f bank-import      # 最后一行应为「共 44 份试卷、1710 道题」，Ctrl+C 退出
docker rm -f bank-import
docker run --rm --user 0 -v "$VOL":/data asktolearn-backend chown -R 10001:10001 /data

# 5) 容器要带题库路径；旧容器没有 ASKTOLEARN_BANK_* 就带三个环境变量重建
if docker inspect asktolearn --format '{{range .Config.Env}}{{println .}}{{end}}' | grep -q '^ASKTOLEARN_BANK_PATH='; then
  docker start asktolearn
else
  echo "旧容器没有 ASKTOLEARN_BANK_*，需带 ASKTOLEARN_BANK_PATH/ASSETS/REPORT 重建"
fi

# 6) 验证
curl -s https://<服务器地址>/capabilities \
  -H "Authorization: Bearer $TOKEN" | grep -o '"bank":true'
curl -s https://<服务器地址>/bank/papers \
  -H "Authorization: Bearer $TOKEN" \
  | python3 -c 'import json,sys; print("试卷数:", len(json.load(sys.stdin)["papers"]))'

# 7) 建立索引
$t = '<令牌>'; $b = 'https://<服务器地址>'
curl.exe -s "$b/bank/embeddings/status" -H "Authorization: Bearer $t"
curl.exe -s -X POST "$b/bank/embeddings/index" -H "Authorization: Bearer $t" `
  -H 'Content-Type: application/json' -d '{"limit":200}'
```


- 多阶段构建：构建阶段用 `uv sync --locked --no-dev --no-editable` 把项目装进 `.venv`（配置页的静态文件在包里），运行阶段只复制 `.venv`。依赖层和代码层分开，改代码不重新下载依赖。基础镜像是 `python:<PYTHON_VERSION>-slim`（`ARG PYTHON_VERSION`，默认 3.14，和 `backend/.python-version` 保持一致）和 `ghcr.io/astral-sh/uv:0.12`；两个阶段的 Python 路径必须一致，`.venv` 才能原样复制。
- 容器里 `ASKTOLEARN_HOST=0.0.0.0`，所以**必须设 `ASKTOLEARN_ACCESS_TOKEN`**，否则后端按设计拒绝启动（这是预期行为，不是 bug）。
- 配置页保存的设置在 `/data/config.json`（`ASKTOLEARN_CONFIG_FILE`），里面有 API Key。要持久化就挂载卷：用命名卷最省事；挂载宿主机目录时要让 uid 10001 可写（`chown 10001:10001 <目录>`），否则保存会报"无法保存配置"。容器以非 root 用户（uid 10001）运行。开了长期记忆的话，记忆库（`ASKTOLEARN_MEMORY_PATH`，默认相对启动目录的 `data/memory.db`）也要放进同一个卷，最好显式设成 `/data/memory.db`。
- 其他设置（LLM、STT、TTS）可以用 `-e` 或 `--env-file .env` 传环境变量，也可以启动后在 `/admin` 里填。`.dockerignore` 排除了 `.env`、`data/`、`tests/` 和 `.venv`，密钥不会被打进镜像；不要去掉这几项。
- `HEALTHCHECK` 请求 `/health`。镜像里没有 curl，用的是 Python。
- 依赖里的编译包（uvloop、pydantic-core、httptools 等）在 `uv.lock` 里都有 CPython 3.14 的 manylinux 轮子，x86_64 和 aarch64 都有，所以 slim 镜像里不需要编译器。升级 Python 版本或依赖后，重新检查这一点。
- Dockerfile 不用 BuildKit 专有语法（没有 `RUN --mount`、`# syntax=`、heredoc），没装 buildx 的经典构建器也能构建。之前用过 `RUN --mount=type=cache`，在没有 BuildKit 的服务器上报错，已去掉；以后加新语法前先想想这一点。构建时要访问 Docker Hub、ghcr.io 和 PyPI（`uv.lock` 里记录的下载地址）。
- iPad 的麦克风需要 HTTPS：容器本身只提供 HTTP，要在前面放反向代理（如 Caddy、Nginx）并保留原始 `Host` 头；配置页的跨站检查会比较 `Origin` 和 `Host`。
- `/chat` 的响应带 `X-Accel-Buffering: no` 和 `Cache-Control: no-cache`，nginx（包括 Plesk）因此不会缓冲流式回答；没有这个头时，回答会攒到缓冲区满或结束才一起到达。这只在本地用 TestClient 验证了响应头，2026-12-01 在 Plesk nginx 反代下实测：没有这些头的旧版本，事件成团到达（一道长一点的题分约 7、12、14 秒三批，短图片题 2.7 秒时一次到齐）；加了之后（服务器上能看到 `Cache-Control: no-cache`，`X-Accel-Buffering` 被 nginx 吃掉看不到），思考内容每 0.5 秒都有，正文约 6.3 到 7.6 秒逐步出现，最长间隔约 1.5 秒，不需要再改 Plesk 的 nginx 指令。反代里如果开了 `proxy_buffering on` 之外的缓冲层（比如 CDN），要另外关掉。
- **验证状态**：这台开发机上 Docker 引擎没有运行（只装了 CLI，没有 buildx，Kiri 引擎也起不来），所以我**没有真正 `docker build` 和 `docker run` 过**；用户在另一台服务器上构建，去掉 `--mount` 后的结果还没有确认。已验证的是同样的安装流程：用 `uv sync --locked --no-dev --no-install-project` 再 `--no-editable` 装到全新的 venv、删掉源码后运行；静态文件在包里；没有令牌时拒绝启动；`/health`、`/admin`、令牌鉴权、保存后重启仍保留配置、健康检查命令都正常。这是在 Windows 上做的，Linux 专有的部分（基础镜像、用户权限、卷、HEALTHCHECK）还没有实测。有 Docker 引擎后，先 build 再 run，检查 `docker ps` 里状态变为 healthy。

## AI 层约定（pydantic-ai）

- **先查文档，不凭记忆写。** Pydantic AI V2 和 Harness 迭代很快，Harness 仍是 0.x，API 在小版本之间可能变化。写代码前对照官方文档：https://pydantic.dev/docs/ai/ （索引见 `llms.txt`）。
- **固定版本。** `pydantic-ai` 用兼容范围，`pydantic-ai-harness` 固定到具体小版本（如 `~=0.77.0`）。升级时读发布说明，单独提交。
- 后端用 `pydantic-ai-slim` 加所需 extras，不装全量 `pydantic-ai`，以控制 sidecar 体积。
- **模型不写死。** 模型标识、base URL、API Key 全部来自配置。优先通过 OpenAI 兼容接口接入国内模型（DeepSeek、通义、Kimi 等），可配置回退模型。
- **一次性模型调用收拢在 `services/llm.py`**：压缩摘要、学习分析、问卷生成、主观题批改、画板旁观都走 `run_once(model, instructions=..., prompt=..., model_settings=..., output_type=..., max_wait=...)`；`quick_model_settings` / `session_id_for` 也在这里（`api/chat.py` 仍 re-export `SUMMARY_THINKING` 等旧名字）。新建这类调用时不要再手写 `Agent(...).run`，超时和结构化输出参数交给 `run_once`。
- 当前用的模型：OpenCode Go 上的 `deepseek-v4.1-flash`（`https://opencode.ai/inference/go/openai/v1`，支持图片，默认开启思考，思考强度只有 low / high / max，**没有关闭选项**）。配置页里有"OpenCode Go"预设；也可用 `https://opencode.ai/inference/openai/v1`（Zen，按量付费）。方法见 `backend/.env.example`。
  - DeepSeek 系列要设 `ASKTOLEARN_LLM_PROVIDER=deepseek`：用 `DeepSeekProvider`，才有正确的思考字段（`reasoning_content`）和 `reasoning_effort`。默认的 `openai` 方言会静默忽略 `thinking` 设置，所以 `ASKTOLEARN_LLM_THINKING` 在其他方言下直接报配置错误。`deepseek` 方言没有 API Key 时（也没有环境变量 `DEEPSEEK_API_KEY`）构造 provider 就会失败，所以配置页里不能先保存方言再补密钥，要一起保存。
  - OpenCode Go 面向编程助手，要求客户端带**自己的 User-Agent**（不能是通用 SDK 名），并要求每个对话带稳定的 `x-opencode-session`。对应配置 `ASKTOLEARN_LLM_USER_AGENT`（如 `AskToLearn/0.1`）和 `ASKTOLEARN_LLM_SESSION_HEADER`（`x-opencode-session`）：会话头的值由 `/chat` 请求里的对话 `id` 经 UUIDv5 得到，同一对话稳定，不把原始 id 发给网关。Go 还要求工作区隐私设置里 Regions 选 Global。免费的 `*-free` 模型只能在 OpenCode 里用，别的客户端收到 403。**已对真实的 Go 网关实测**（2026-12-01，通过已部署的后端，`llm_thinking` 留空即用服务商默认）：带 UA 和会话头的请求被接受，思考默认开启（有 reasoning 事件），文字和图片提问都能回答；一道简短题总耗时约 14 秒，约一半在思考。显式设置 `reasoning_effort` 没测过。Go 是否把本应用的流量当作允许的用途，要用户自己确认。
  - 请求头在 `build_model_settings(settings, session_id, thinking)` 里一次算全：运行时传入的 `model_settings` 会整体替换 Agent 上的同名项（浅合并），分开传会丢掉 User-Agent。
  - 思考内容会作为 `reasoning` 片段流到前端，用 x 的 `Think` 显示（`components/Thinking.tsx`：思考时展开，结束自动收起；设置里可以整个关掉）；多轮对话时 pydantic-ai 会把它按 `reasoning_content` 字段原样带回模型。关掉显示、或思考内容还没到时，助手消息只显示"思考中…"。
- 联网工具（`agents/web.py`）：配置页的"联网工具"决定是否给模型 `WebSearch`（`web_search`：关闭 / `duckduckgo` / `tavily`，Tavily 要 `web_search_api_key`）和 `WebFetch`（`web_fetch`）。用的是 pydantic-ai 的内置能力：模型自己支持联网就用模型的，否则退回这里的本地工具；当前 OpenAI 兼容的 `OpenAIChatModel`（包括 OpenCode Go）不支持，走本地工具。本地工具包了一层，把结果里的网址作为 `ToolReturn(metadata=[SourceUrlChunk])`，经适配器变成 `source-url` 片段到前端，按模型输出的位置显示成"参考了 N 个网页"（每条前面是站点自己的 favicon，加载不出来退回通用链接图标）；这些元数据不会发给模型。`tutor.py` 在启用联网时追加 `WEB_INSTRUCTIONS`（需要最新信息才查，回答里写明来源）。依赖是 `pydantic-ai-slim` 的 `duckduckgo`、`tavily`、`web-fetch` extras。多轮对话时前端会把 `tool-*` 和 `source-url` 片段原样带回，适配器接受并忽略（已有测试）。网页抓取在后端发请求，带 SSRF 防护，别绕开。
- Agent 定义放在 `agents/`，一个文件一个职责。依赖（数据库、用户上下文）通过 `deps` 注入，不用全局变量。
- 普通问答输出流式文本。只在需要机器可读结果时才用结构化输出（如知识点标签、错题记录）。
- 对前端的流式协议用 `VercelAIAdapter`（`pydantic_ai.ui.vercel_ai`），在 FastAPI 路由中调用，前端用 `useChat`。
  `backend/src/asktolearn/api/chat.py` 里的 `AI_SDK_VERSION` 必须和前端 `ai` 包的主版本一致（目前都是 7）。升级任意一边时同时改另一边，并用真实客户端验证。
- **Harness 的使用范围：**
  - 允许：`Memory`（跨会话记住薄弱点和进度）、Compaction（长对话压缩）、Guardrails（限制回答范围）、Planning（复杂题分步规划，按需）。
  - 禁止：`Coder`、`Shell`、`FileSystem`、`LocalWorkspace` 等能读写文件或执行命令的能力。这是面向学生的应用，AI 不应能触及用户的机器。
  - `Memory` 的命名空间由后端解析：现在是单用户安装，一套记忆；将来一个后端服务多个学生时，再按用户分开存。
- 学习存储已经实现（`services/learning.py` 是门面，表按职责拆在 `services/concepts.py` / `mistakes.py` / `answers.py` / `profile_store.py`，时间工具在 `learning_time.py`；接口在 `api/learning.py`），提示词、工具和作答记录已接入 Agent（见"教学工具与外部工具协议"）。和记忆共用 `memory_enabled` / `memory_path`（同一个 SQLite 文件，不同的表），`Services.learning` 在记忆关闭时为 None。表：`concepts(name 主键, display, attempts, correct, streak, last_at, due_at, stability, difficulty)`（`name` 是 NFKC + 折叠空白 + 小写后的规范名，`display` 是第一次见到的写法，最长 30 字）、`quiz_results(tool_call_id 主键, concept, correct, elapsed_ms, at, question, options JSON, answer, choice, explanation)`（只留最近 2000 条；后五列是题目快照，老库启动时 `ALTER TABLE` 补列（`concepts.py` 的 `_migrate_quiz_snapshots`，可重复执行），老行这几列是 NULL）、`profile(key 主键, value, updated_at)`、`mistakes(tool_call_id 主键, concept, question, options JSON, answer, choice, explanation, at, resolved_at)`（只留最近 500 条；题库批改来的主观题错题 `options` 是 `[]`、`answer` / `choice` 是 `{"text": ...}` 的 JSON，读出来的 `Mistake.answer` / `choice` 因此是 `int | dict`；`Mistake.question_id` 不在表里，由 `/learning/mistakes` 按 `tool_call_id` 补）。老库的 `concepts` 有 `box` 列：第一次连接时重建表（`concepts.py` 的 `_migrate_boxes`，`BEGIN IMMEDIATE` 后再查列，可重复执行），盒子对应的间隔 `0/1/2/4/7/15/30` 天当初始稳定度（0 取 0.1）、难度 5、`due_at` 不动。`record_quiz(tool_call_id, concept, correct, elapsed_ms=None, at=None, snapshot=None, *, rating=None, text_mistake=None) -> bool` 靠主键冲突保证幂等（整段历史每轮重发，重复的返回 False、什么都不改；被删掉的知识点和错题也不会因为重发而复活；`rating` 给题库批改用，按得分率直接定 Good / Hard / Again，`text_mistake` 是主观题错题、同一事务里按文本形状写进错题本）；`snapshot`（`QuizSnapshot`：题干、选项、答案、所选、解析）对**对错都存**进 `quiz_results`，答错时同一事务里再记进 `mistakes`（概念名用展示名）；重做错题也存快照，但不重复进错题本（由门面决定是否写错题本），`exercises.record_answers` 对每次作答都传它。复习算法是 FSRS-5（`services/fsrs.py`，默认权重 19 个、遗忘曲线 `(1+19/81·t/S)^-0.5`、目标保持率 0.9、间隔 1~365 天，公式和权重对照 py-fsrs 5.1.3 核过，`tests/test_fsrs.py` 里是它生成的参考值）：答错 Again、答对且 `elapsed_ms` > 90 秒 Hard、其余 Good，不用 Easy；第一次作答直接按初始稳定度排期，距上次不满一天按同日复习（w17、w18）；参考实现按整天算提取概率，这里用带小数的天数。`due_at = at + interval_days(S)`、答错 streak 清零；跳过的题不调用。`Concept` 带 `stability` 和 `retrievability`（读时按此刻现算，不入库），没有盒子。`due_total()` 是到期总数，不受 20 条列表限制。`answer_mistake(id, choice, elapsed_ms, at)` 服务端判对错（不存在返回 None，越界抛 `ValueError`），答对设 `resolved_at`，不论对错都在同一事务里按一次新的作答记入知识点（新生成的 `redo-…` id）。画像键固定（`PROFILE_KEYS`：goal、exam_date、stage、subjects、study_hours、level、style），值限 200 字，空值即清除，`days_left()` 用小解析函数（不引依赖）从 `exam_date` 算倒计时。`build_learning_instructions(store, now)` 生成「已知画像 / 还不了解（前 3 项）/ 薄弱知识点（≤5）/ 到期待复习（≤5）」，总长有上限；读库失败会抛异常，接入时要像记忆那样降级为不注入。`notes` 增加 `kind`（habit / confusion / other，旧库启动时补列），`add_note(text, kind, replaces)` 可改写旧条目，`update_note` 供 `PATCH /memory/{id}`。接口（同一访问令牌，记忆关闭时 501）：`GET /learning`（due / weak / recent 各最多 20 条、`due_total`、stats、profile、exam_days_left）、`POST /learning/concepts` `{name}`（手动把知识点加入复习：新建 201、已存在 200，`due_at` 置为现在、attempts=0，已存在只提前不推后；`{name, display, created}`，名字走同一套规范化与 30 字限制；手动加入的点不进 `weak`，因为 `weak` 只看作答过的）、`DELETE /learning/concepts/{name}`、`GET /learning/mistakes`（`{mistakes, open_total}`，未攻克的在前、按时间新的在前，最多 200 条；每条另有 `question_id`：考试来的错题从 `exam:<考试 id>:<题目 id>` 直接取，练习 / 批改来的（`bank:<作答 id>` / `grade:<作答 id>`）拿作答 id 查题库的 `attempts`，题库没导入、查不到、老库都是 `null`，聊天里自编的题始终 `null`）、`POST /learning/mistakes/{id}/answer`（`{choice, elapsed_ms?}` → `{correct}`，404 无此题、422 选项越界）、`DELETE /learning/mistakes/{id}`、`PUT|DELETE /learning/profile/{key}`、`GET /learning/answers`（`concept` 按规范名精确匹配、`correct=true|false`、`limit` 1–100 默认 50、`before` ISO 时间往下翻页 → `{items, total}`，新的在前，`id` 是 tool_call_id，`concept` 取 concepts 表的展示名，`total` 不受 `before` 影响）、`GET /learning/insights?tz=<分钟，东为正>`（最近 30 天按学生时区分天、没做题的天补 0，`active_days`、`streak_days`（今天没做就从昨天数）、`attempts_30d` / `correct_30d` / `avg_elapsed_ms`、`weakest`（作答 ≥2 次、正确率升序、≤5）、`slowest`（作答 ≥2 次且都有用时、平均用时降序、≤3）、`mistakes_open` / `mistakes_total`）；CORS 的 `allow_methods` 已放行 PUT、PATCH。
- 笔记本与学习计划（`services/notebook.py`、`services/plan.py`、`api/notebook.py`、`api/plan.py`）：和记忆、学习存储同开关、同文件，`Services.notebook` / `Services.plan` 记忆关闭时为 None，接口 501（`/capabilities.learning` 不变）。
  - 笔记本：表 `bookmarks`，上限 500 条，满了 POST 返回 409；`text`≤4000、`note`≤500、`title`≤100 字。`GET /notebook?q=&limit=&offset=` 分页取（新的在前，在 text / note / title 里子串匹配；`limit` 1–100 默认 50，`offset` ≥0 默认 0），返回 `{items, total, has_more}`：`total` 是 `q` 过滤后的总数、不受分页影响，`has_more` 是还有没有下一页，`items` 保留原字段名（老客户端只读它）。`POST /notebook` `{text, note?, source?: {conversation_id, message_id, title}}`（同一会话里同样的 text 已收藏过就返回那一条，200；新增 201）、`PATCH /notebook/{id}` `{note}`、`DELETE /notebook/{id}`、`DELETE /notebook`。来源只存会话 id 和标题，会话内容在各设备本机。
  - 学习计划：表 `plan_items`（`id, day, text, done, created_at, scope, month, progress, evaluation, suggestion, updated_at`），上限 300 条，text≤80 字、评价 / 建议各 ≤300 字。`scope` 是 `day`（某天要做的）或 `month`（这个月的阶段目标）；月计划的 `day` 固定是该月 1 号、`month` 是 `YYYY-MM`，日计划的 `month` 为空。老库（只有前五列）第一次连上由 `plan._migrate_progress` 补列（`BEGIN IMMEDIATE` 后查列，可重复执行）：完成的项补成 `progress=100`、其余 0，`updated_at` 回填 `created_at`。`GET /plan?today=YYYY-MM-DD` 返回全部未完成项加最近 14 天内的已完成项（加本月的月计划，哪怕 1 号已过保留期；按 day、id 排）、`today`、`exam_days_left`（按这个 today 算；缺省取服务器本地日期）；`POST /plan` `{day, text, scope?, month?}`（月计划把 `day` 归到该月 1 号；日计划带 `month`、月和日期对不上都是 422）、`PATCH /plan/{id}` `{done?, text?, day?, progress?, evaluation?, suggestion?, month?}`（空 patch 422；月计划改 `day` / `month` 时另一个跟着走）、`DELETE /plan/{id}`、`DELETE /plan`。**`done` 和 `progress` 是同一件事的两种说法**：`done=true` → 100，`progress=100` → `done=true`，`done=false` → 0（不留「没做完但 100%」），两个都给时以 `progress` 为准；每次改动写 `updated_at`。
  - 学习计划的 AI 工具（`Services.plan` 不为 None 才注册，和 `learning` 分开判）：`set_plan(items)`、`get_plan()`、`update_plan_item(item_id, progress?, done?, evaluation?, suggestion?)`。
    - `set_plan`：一次最多 60 项，`scope` 默认 `day`；**日计划和月计划分开替换**——这次没给月计划就不动已有的月目标（反之亦然），空列表当清空。带 `id` 的项原地更新（类型沿用原项，进度、评价、建议没给就保留），所以模型把 `get_plan` 里的编号带回来时不会丢进度。总数超上限时先丢最旧的已完成项。day 须在 [今天-1, 今天+400]，违规 `ModelRetry`。「今天」取 `client_context.local_time` 的日期，没有就用服务器本地日期。
    - `get_plan`：只读摘要，每项带 `[#编号]`、日期 / 本月、进度、评价、建议，再列几条最近完成的；读库失败回一句「没能读到」，不让提问失败。
    - `update_plan_item`：一次改一项；编号不存在、一个字段都没给、越界（progress 0–100 由 `Field` 挡）都 `ModelRetry`；写库失败只回一句「没能更新」。
  - 每次请求注入一小段「学习计划」（`build_plan_instructions`，≤10 项、≤900 字）：今天、逾期、之后各自的未完成数和本月目标数，再列几项（月目标、逾期、今天、之后依次），每项带编号、进度和一句评价 / 建议（各截到 24 字）；读库失败只丢这一项。PLAN 提示词段在学习存储可用时拼入：缺信息先问、日计划 7–14 天 / 月计划 2–4 条阶段目标、学生汇报进度才用 `update_plan_item` 改（不虚报）、评价建议要具体短可执行、问计划先 `get_plan`、逾期未完成要问是否顺延。
- 调查问卷与学习分析（`services/survey.py`、`services/survey_catalog.py`、`services/survey_generation.py`、`services/analysis.py`、`api/survey.py`、`api/analysis.py`）：和记忆同开关、同文件，`Services.survey` / `Services.analysis` 记忆关闭时为 None，接口 501（`/capabilities` 不加字段，问卷随 `learning`）。
  - 问卷：表 `survey_sections(id 主键, subject, title, kind, questions JSON, source, created_at)`、`survey_answers(qid 主键, value JSON, updated_at)`。题目 `{id, text, kind: single|multi|scale|text|date, options?, hint?, profile_key?, topic?}`；答案 `scale` 0–4、`single` 选项下标、`multi` 下标列表、`text` ≤200 字、`date` YYYY-MM-DD，`null` 清除。`GET /survey` → `{status: none|partial|done, updated_at, sections, answers}`：基本情况（`basics`，静态，7 题正好对应 7 个画像键）总在；`done` 要答了 `basics-goal` 和 `basics-subjects`，一题没答是 `none`。`POST /survey/sections` `{subject, regenerate?}`：已有且不要求重生成就直接返回；否则让模型结构化输出 8–15 道 scale + ≤3 道补充题，题量 / 选项 / id 校验不过、超时 45 秒、模型不可用都回退 `survey_catalog.py` 的静态大纲（离线模型直接用静态）。题目 id 是 `<科目前缀>-<规范化考点名>`，重新生成时 id 对得上的旧答案保留、对不上的删掉。`PUT /survey/answers` 先整批校验再写（未知 qid、类型不符、越界都 422，一批里有一题不合格整批不写），带 `profile_key` 的题同步画像（选项文字用「、」连，清空即清画像）。`DELETE /survey` 清答案和生成的分节（基本情况保留，画像里已有的值不动），`DELETE /survey/sections/{id}` 只清这一节的答案（题目保留）。
  - 自评注入：`build_survey_instructions(store)` ≤600 字，「学生自评（未经做题验证，以做题记录为准）：数学二：极限 没学过、…」，每科 0 分在前，超长截断；读库失败只丢这一项。PROFILE 提示词段要求据此选难度、少问已经知道的基本情况，和做题记录冲突时以做题记录为准。
  - 学习分析：表 `analysis(id, text, created_at)`，只留最近 10 份。`GET /learning/analysis` → `{analysis: {text, created_at} | null}`；`POST /learning/analysis` 的输入全部由服务端拼（画像、记得的事、自评、30 天数据、薄弱 / 到期知识点、错题数，**不信客户端传的任何内容**），无工具、无记忆、思考用最低档（`quick_model_settings`），超时 45 秒；没有做题记录也没有自评时 409，两次调用至少隔 30 秒（`app.state.analysis_limiter`，和画板旁观共用一个 `MinInterval` 实现），模型失败 / 超时 503。**分析文本是模型输出，不进后续提示词**：模型读自己的旧结论会越滚越偏，学生看到的旧分析也不该变成事实。
- 长期记忆已经实现（`services/memory.py`、`agents/tutor.py`、`api/memory.py`）：SQLite 表 `notes(id, text, created_at)`，文本归一化后去重（`text` 上有唯一索引，`add_note` 用 `INSERT ... ON CONFLICT DO NOTHING` 先写后读，多线程同时记同一条不会重复也不会报锁；旧库里已有的重复行在第一次打开时去重）、超过 `max_notes` 淘汰最旧的。表只在 store 第一次连接时建一次（`services/database.py`，文件被删掉后会重建）。`ASKTOLEARN_MEMORY_ENABLED`（默认关）、`ASKTOLEARN_MEMORY_PATH`（默认 `data/memory.db`，和配置文件一样相对启动目录）、`ASKTOLEARN_MEMORY_MAX_NOTES`（默认 50）；其中开关和条数上限也能在配置页「记忆与学习」里改（开关写进 `config.json`，重启后保持），路径仍然只能用环境变量。开启后：agent 多一个 `remember` 工具让模型自己记（常错的知识点、目标院校、答题偏好）；`instructions` 改成可调用对象，每轮从库里读最近 20 条 / 1k 字注入"你记得的关于这个学生的事"，并提示以学生这一轮说的为准。读库失败只丢记忆，不能影响这次回答；`remember` 写入同理：内容为空或太长时抛 `ModelRetry` 让模型改完再记，SQLite / 磁盘错误只记日志、告诉模型"这次没能记住"（它是同步函数，pydantic-ai 放线程池跑，SQLite 等锁不卡事件循环；每轮注入记忆的 `instructions` 函数同样是同步函数，pydantic-ai 也放线程池）。提示词里写明只记学生自己说的，网页和工具返回的内容不记（开了联网抓取后，网页可以诱导模型写记忆，而记忆会进每次请求的 system 提示）。`/memory` 的 GET / POST / DELETE 走同一个访问令牌，关闭时统一 501，路由是同步 `def`（FastAPI 放线程池，SQLite 不堵事件循环）；**CORS 必须放行 DELETE**（`app.py` 的 `allow_methods`），否则浏览器和桌面端都发不出去。
- 教学工具与外部工具协议（`agents/prompts.py`、`agents/tools.py`、`services/exercises.py`、`agents/context.py`）：
  - 提示词在 `prompts.py`，按主题拆成小段（CORE、EXPLAIN、QUIZ、VISUAL、BOARD、STUDENT、PROFILE、MEMORY、MEMORY_PROFILE），`build_instructions(web, vision, memory, learning)` 按能力开关拼装（出题、可视化、询问学生总有；BOARD 要 vision；画像相关要有学习存储；记忆段要开了记忆），`tutor.py` 只负责建 Agent。改提示词时改对应的段，并更新 `tests/test_prompts.py`。`instructions` 顺序：静态拼装 → 记忆 → 学习情况 → 学生自评 → 学习计划 → 环境信息；后五项每次请求重读，读失败只丢这一项。
  - 工具：`ask_question`（出单选题）、`ask_student`（问学生一个问题，可选项和自由回答，`profile_key` 对应画像项）、`view_board`（看画板，仅 vision 开启）、`propose_action`（AI 的主动建议，见「AI 建议与受控动作」）是**外部工具**；`show_visual`（展示 HTML/SVG 小图形，`title`、`html` ≤20KB、`height` 200–600 默认 320）在服务端立即返回，前端按工具输入渲染；`show_mindmap`（思维导图，`title` ≤40 字、`outline` ≤3000 字的缩进大纲：每行一个节点、每级缩进 2 个空格、行首可带 `- `，第一行是唯一的根，3–60 个节点、最深 4 级、每个节点 ≤30 字）同样在服务端立即返回，校验在 `services/mindmap.py`，违规用校验错误（指出第几行）让模型重试。`remember(text, kind, replaces)`、`forget(id)` 要开了记忆，`set_profile(key, value)` 还要有学习存储，`set_plan` / `get_plan` / `update_plan_item` 要开了计划存储（见「学习计划」）；记忆提示里每条带 `[#编号]`。入参都是 snake_case，校验失败或业务限制（`ask_student` 同一对话最多弹两次询问卡，**只限询问卡，画像写入不受这个次数限制**；`propose_action` 每对话最多两次、同一个动作只提一次；`profile_key` 非法、画像已有、本对话被跳过过）用 `ModelRetry` 让模型改，被打回的调用不算次数。画像随时可以被 `set_profile` 覆盖：学生换学校 / 科目 / 阶段 / 讲法偏好，或和已有值不一致时直接改，不要因为已有值就只记笔记。
  - 外部工具协议：Agent 的 `output_type=[str, DeferredToolRequests]`。模型调用外部工具时校验入参、通过后这一轮以 `CallDeferred` 结束，前端把输出写进助手消息里对应的 `tool-<名>` part（`state: output-available`）再提交，适配器把它当工具结果续跑。前端提交的输出：`ask_question` 是 `{choice: number, elapsed_ms: number}` 或 `{skipped: true}`；`ask_student` 是 `{choice?: number, text?: string}` 或 `{skipped: true}`；`view_board` 是图片 `{kind: "binary", media_type: "image/png", data: <base64>}` 或 `{empty: true}`（前端已自己丢了旧图时可发 `{omitted: true}`）。`present_history` 在发给模型前把这些输出转成文字（所选项、对错、正确答案、概念名）；`view_board` 的图只留最新一轮，旧的换成文字占位，省 token。
  - 作答记录：`/chat` 在派发前扫描历史（`exercises.record_answers`）。`ask_question` 的对错由服务端按题目里的 `answer` 判，**不信客户端传来的对错**；调用 `record_quiz(..., snapshot=...)`（快照带题干、选项、正确答案、所选、解析，对错都存；答错时同一事务进错题本），靠 `tool_call_id` 幂等（历史每轮重发）；跳过的、下标不合法的不记；概念名不合格（`ValueError`）只记 warning。`ask_student` 带 `profile_key` 且学生作答时自动 `set_profile`，但只认历史里**最后一条**消息，免得重发的旧答案盖掉学生后来在界面里改的画像。存储失败只记日志，不影响回答。
  - `client_context`（`/chat` 请求体的可选字段）：`{board: {strokes, updated_at} | null, file: {name, page?} | null, local_time: ISO 带时区, detail?: "brief" | "deep"}`。`detail` 是讲解细度（缺省为标准），变成一行提示：速览只给结论和一句依据、不超过 150 字，详解每步写依据、先例子后抽象；不认识的值按坏数据处理。pydantic 严格校验，未知字段忽略，坏数据整份丢弃并记 warning，不会让提问失败；通过 `deps` 交给 `instructions`，变成一两行动态提示（画板几笔、几分钟前改过，正在读的文件和页码，学生本地时间）。每次请求只对这一次有效，不进历史。
  - `POST /board/glance`（`api/board.py`，要 vision，否则 501）：体 `{image: data:image/png|jpeg 的 data URI, question?: ≤500 字, context?: ≤4000 字}` → `{note: string | null}`。用 `services.tutor_agent.model` 做一次不带工具、不带记忆的单轮调用，思考用最低档（`quick_model_settings`，和压缩摘要同一套），超时 20 秒；超时、出错、回复以 OK 开头都返回 `{note: null}`（出错记 warning）。**上下文**：`context` 是前端拼的最近几轮对话（学生的问题 + AI 的解答，表头写明角色），有它就用它当题干（否则用 `question`）。提示词要求模型**先自己把题做一遍再逐行核对**，最后一行结果和正确答案不一致也算明显错误，只指第一处、不讲解、不给完整解答；只有画板上没有任何可核对的式子时才回 `OK`（不再把「没写完」「看不清」一律当成没问题）。进程内两次放行至少隔 10 秒（`MinInterval`，单调时钟，存在 `app.state.glance_limiter`），更快返回 429；图片只收内嵌数据（和 `/chat` 共用 `require_inline_image`）。
  - 离线模型 `test` 用 `TestModel(call_tools=[])`，不调用任何工具，免得调试界面时随机弹题。测试里用 `FunctionModel` 走完整的两轮续跑（见 `tests/test_quiz_chat.py`）。
- 长对话压缩已经实现（`services/compaction.py`、`services/summaries.py`、`api/chat.py`）：`ASKTOLEARN_COMPACTION_ENABLED`（默认关）、`ASKTOLEARN_COMPACTION_RATIO`（默认 0.6）、`ASKTOLEARN_LLM_CONTEXT_TOKENS`（默认 128000）、`ASKTOLEARN_COMPACTION_TIMEOUT`（摘要最多等多少秒，默认 20）、`ASKTOLEARN_COMPACTION_PATH`（摘要库，默认 `data/compaction.db`，开启压缩时必须设置，容器里要放进挂载的卷）。开关、窗口、比例和超时都在配置页的「长对话压缩」里可改（`VALUE_FIELDS` 里的 `compaction_enabled` / `llm_context_tokens` / `compaction_ratio` / `compaction_timeout`），只有摘要库路径仍只能用环境变量。`/chat` 派发之前先估算 token（中文按 1 字 1 token、其他按 4 字符 1 token、图片算 1000、**工具输出按文字长度也算**——它会经 `present_history` 变成正文发给模型），超过窗口的 60% 就把较早的轮次交给同一个模型总结，替换成一条 `[前情提要]` 的 user 消息，末尾保留 6 条且不把一轮拆开。**摘要是滚动的**：按 `/chat` 请求里的对话 `id` 在 SQLite（`summaries` 表）存一行「摘要覆盖到第几条 + 那一段的指纹 + 摘要文本」，下一轮指纹对得上就只把「旧摘要 + 新进入压缩区间的消息」交给模型合并；对不上（前面被改过、对话被截短、换了对话）就从头总结，不会把别的内容的摘要拿来用。摘要上限 400 字，所以多轮滚动不会越滚越长。表按 30 天过期、最多 1000 行清理（用户删对话后后端不知道，所以靠过期兜底）。存储读写失败只记日志、当作没有，压缩照常。**摘要只发正文**：图片换成「（图片）」占位，思考过程、工具调用的输入和输出一律不进摘要（工具结果常是整页网页，结论已经写在助手正文里），只有出题和询问学生各留一行（"出过题（概念：X，学生选对/选错/跳过）"、"问过学生：…，答：…"），它们是掌握情况的证据，正文里没有；工具 part 和思考过程也不参与指纹（前端存历史会去掉思考过程，重开会话后不能因此重新总结）。保留的最近 6 条原样发送，里面的图片和工具 part 照旧。**摘要要快**：它发生在响应头之前，所以只等 `compaction_timeout`（默认 20 秒，要小于反代的读超时，nginx 默认 60 秒），并且不用这一条提问的思考强度——deepseek 方言固定用 `low`（`api/chat.py` 的 `SUMMARY_THINKING`，该模型没有「关闭」），其他方言不带这个字段；超时、模型报错都原样发送，压缩失败绝不能让 `/chat` 失败。注入点是 `_ChatAdapter.from_request`（`prepare_messages` 回调：先记作答，再压缩，最后转写工具输出）：只改 `adapter.run_input.messages`，摘要不回写前端历史，所以前端不用知道这件事。已知不足：摘要库在服务端留着对话的摘要文本（与记忆库一样要保护好数据目录）；多个进程同时处理同一个对话时后写的覆盖先写的（指纹校验保证覆盖后依然正确，最多多总结一次）。
- 追问建议（`api/suggest.py`、`services/suggest.py`、前端 `hooks/useSuggestions.ts` + `components/SuggestedQuestions.tsx`）：回答结束（`status === "ready"`）后前端带最近 6 条文字消息（每条 ≤1200 字，图片和工具调用不参与）调 `POST /suggest` `{conversation_id, messages}`。服务端拼「画像 / 距考试 / 薄弱知识点 / 到期待复习 + 最近对话」，用 `run_once`（无工具、无记忆、`quick_model_settings` 最低思考档、10 秒超时）产出结构化 `Suggestions`；`clean` 只留有用的问题：空串、短于 5 字的空话（`VAGUE` 里的「举个例子」「为什么」这类）、超过 18 字和重复的都丢掉，最多 3 条。每条要能单独看懂、点到具体知识点（「什么是洛必达法则」「泰勒展开怎么用」），不能是「再来一题」这种没有对象的短句。失败 / 超时 503，前端**静默**：不弹错、不影响提问。建议按「最后一条回答的消息 id」存，换了回答旧的一批立刻不显示；同一条回答只问一次（`asked` 集合），点一条直接 `send`。挂载时已经答完的那条算历史（`baseline`），打开旧会话不会为它发请求。`/capabilities.suggest` 恒为 true，偏好 `suggest`（默认开，设置 → 回答 → 推荐追问，关掉就不发请求）；只有主会话传这个开关，子会话和快捷提问不发。
- 教学行为（系统指令的目标）：
  - 解答分步骤，指出涉及的知识点。
  - 数学公式用 LaTeX，前端负责渲染。
  - 不确定时明确说明，不编造结论、出处或题目答案。
  - 默认中文回答。

## 历年真题题库（阶段四 4a）

- 独立 SQLite：`ASKTOLEARN_BANK_PATH`（默认 `data/bank.db`）、素材目录 `ASKTOLEARN_BANK_ASSETS`（默认 `data/bank-assets`）、导入报告 `ASKTOLEARN_BANK_REPORT`（默认 `data/bank-report.json`）。三项只能用环境变量，**不进配置页的可编辑项**；库、素材和报告都不进仓库。和记忆库分开打开，没导入时读接口返回 404（不是 500），`/capabilities.bank` 为 false、客户端不显示「真题」入口。
- 代码在 `bank/`：`schema.py` 建表（`CREATE TABLE IF NOT EXISTS`）、`models.py` 的题型常量与答案处理（`answer_choices`、`parse_choice_letters`、`as_object` 这类取值函数）、`store.py` 查询/统计/校对写入、`cli.py` 导入命令、`importers/` 四个来源的适配器、`jsliteral.py` 数学题库的 JS 字面量解析、`report.py` 导入报告和终端表。表：`papers`、`sections`（材料放这里，多个小题共享一份只存一份）、`questions`（`options`/`answer`/`images`/`tags` 是 JSON；`topic` 是导出的知识点，统计和作答都按它；`chapter` 只有 408 有（教材章，如「线性表」「中央处理器」），其它科是 NULL；`verify` 见下；`retired=1` 的题保留但不进列表和统计）、`topics`（考点受控词表，`subject + chapter + topic` 主键，`chapter` 空串表示这一科平铺；导入时按该科现有的题重算，见下）。
- 考点归并（`bank/topics.py`）：同一考点在各来源里有多种写法（「定积分的应用」「定积分应用」「定积分及其应用」），所以查询时现算一个归并键：NFKC + casefold、去掉「以及 / 及其 / 的」、把「和 / 、 / , / &」统一成「与」、抹掉标点空白符号（`+` `#` 保留，`B+树` `C++` 是名字的一部分）。规则**只管写法不管词义**：斜渐近线和斜渐近线计算、敛散性和收敛性都不合并。`questions.topic` 原值不动，规则改了不用重导入。`BankStore` 打开连接时用 `topics.attach` 装上两个 SQL 函数：`topic_key(名字)` 归并键、`topic_display(科目, 名字)` 词表里的展示名（同一归并键取题最多的写法，题数相同取更短）；`/bank/topics`、统计、按考点筛题都按归并后的名字工作，`topic` 参数仍兼容原始写法。
- 题目标记（`question_marks(question_id 主键, kind 'star'|'unsure', note, created_at)`，`bank/schema.py` 建表，老库自动补）：一题只留一个标记，`PUT /bank/marks/{question_id}` `{kind}`（`null` 清除）、`GET /bank/marks?kind=&subject=`、`GET /bank/questions` 加 `mark=star|unsure` 筛选。标记不缓存（写了要让筛选和题号条立刻变）。
- 按掌握度挑题（`bank/recommend.py`，纯函数 + `BankStore.recommend_pool` / `find_by_ids`）：学习存储里的概念名就是作答时题目的考点，和题库按归并键对上。先给薄弱 / 到期考点下**做错过的**题，再给没做过的；最近一次答对的不再推；不够时按题补充（题多的考点自然抽到得多）。没有学习存储或没有记录时退回随机，返回里 `topics` 为空、`fallback=true`，界面和模型都要说明这是随机挑的。`GET /bank/recommend?subject=&limit=&exclude=` 给前端；Agent 侧是 `pick_weak_questions(subject?, limit≤5)`，只在题库就绪**且**学习存储可用时注册，输出带题号让模型接着用 `ask_bank_question` 出题。
- 考点受控词表：不引入外部大纲，直接从导入的题算出来——`save_paper` 成功后在同一事务里 `DELETE FROM topics WHERE subject=?` 再按 `p.subject, COALESCE(q.chapter,''), q.topic` 统计非作废题（别的科不动，重复导入和作废后计数都对；`PATCH ... retired` 也顺手重算）。老库在 `BankStore` 第一次连接时由 `store.migrate_chapter` 补 `chapter` 列，并给还没有词表的科目补一次（升级后没重新导入也有考点可选，章信息只能落到平铺）。408 的章节粒度是教材的章（26 个，如「线性表」「树与二叉树」「传输层」），`book`（数据结构 / 计算机组成原理 / 操作系统 / 计算机网络）在 tags 里，没做更粗的一层分组；408 的综合应用题没有章，落在空串那一组（前端写「未分章」）。
- 导入：`uv run --no-sync python -m asktolearn.bank.cli import --root <qbank> --since 2016 [--subjects ...] [--out] [--assets] [--report]`。一份试卷一个事务，单题解析失败只记 warning 并跳过，不让整份失败；重复导入是 upsert，不产生重复题，**源里已经没有的题会被标成 `retired`**（不再进列表、搜索、统计和词表，作答与修订记录保留）。`verify='manual'` 的题整行保留（不覆盖、也不因为来源里缺了就作废），其他题的 `retired` 不重置。单份卷写库失败或整份来源读坏（坏 JS、编码）时只跳过它/这一科，其余继续导，导入报告照常写。
  - 政治（`Nishino0525Nanase__kaoyan-politics/dist/questions.json`）：每年 16 单选 + 17 多选 + 5 分析，分值 1/2/10；分析题的 `referenceAnswer` 进 `answer.text`，`explanation` 只当解析存；来源标 `verified=true` 的题记 `ok`，`false` 的记 `single_source`。
  - 数学二（`3456038583-gif__kaoyan-math-site/data<年>.js`）：只取 `PAPERS['<年>-2']`。JS 用纯 Python 解析器（不 eval、不依赖 Node，支持 `R\`...\`` 原始字符串、单/双引号、数组、数字、注释），按 `Q(...)` 逐题切段，坏掉的一道只跳它自己。`<fig>` 转成 Markdown 图片并复制素材，`<br>` 转换行。分值按卷面结构折算（2016–2020：选择 8×4、填空 6×4、解答 15–19 各 10、20–23 各 11；2021 起：选填各 5、第 17 题 10、18–22 各 12），每年都是 150。
  - 英语二（`LIziak112__structured-kaoyan-english/data/<年>-2/<年>-2.json`）：一个 group 就是一个大题，完形全文 / 阅读一篇篇章 / Part B 正文 / 翻译原文存成 `material`；Part B 的 A–G 选项复制进每道题，答案下标才是对的；小题没带分值时按它所在大题的分数平摊（2025 整卷没有小题分值）。完形、Part B、翻译的小题原本没有题干，导入时补「第 N 空 / 第 N 题（见材料）」占位；正文看材料里的 `{{n}}` 占位。2026 年主库没有，用 GitHub 上 `harmsworth/English2` 的 `data/exams/papers-2026.json` 转成同一结构放在 2026-2 目录里（题号按卷面顺序：完形 1–20、阅读 21–40、Part B 41–45、翻译 46、小作文 47、大作文 48；分值 20×0.5 + 20×2 + 5×2 + 15 + 10 + 15 = 100）。
  - 408：单选用 `chiyunxian__408`（`book/chapter/point` 的中文名从同仓库的 `data/questions.js` 取，进 tags；`chapter` 列取章名，`book` 只进 tags），综合题题干用 `1deaaa__22408/历年408真题/<年>-408真题.md`（按 `### 第 N 题（X 分）` 分块，41–47），综合题答案取 `2157yy__408/public/question-details.json` 的 `answerText`（按 `id=<年>-NN`）；单选答案再和 2157yy 对一遍，一致才标 `ok`，不一致只告警、仍用 chiyunxian。2026 综合题是回忆版，标 `single_source`。
- 素材：复制到 `<assets>/<subject>/<year>/<文件名>`，DB 只存相对路径（原仓库路径不写进 DB）；同一张图在一个 run 里只复制一次，同年同名但是另一张图才加题号前缀。`GET /bank/assets/{path}` 先拒绝绝对路径和 `..`，再把解析后的真实路径限制在素材目录里，并且要访问令牌——所以网页里不能直接 `<img src>`，配置页是带令牌 `fetch` 出 blob 再显示（页面的 CSP 因此把 `img-src` 放开到 `blob:`）。
- 接口（都要访问令牌；读接口是同步 `def`，SQLite 不堵事件循环）：`GET /bank/papers?subject=`、`GET /bank/papers/{id}`（试卷 + 大题 + 题目）、`GET /bank/questions?subject=&year=&kind=&topic=&chapter=&q=&limit=&offset=`（返 `{questions, total}`，`topic` 和 `chapter` 都按 tags 匹配）、`GET /bank/topics?subject=`（考点受控词表：`{chapters: [{chapter, topics: [{topic, questions}]}]}`，章按名字、章内按题数降序；408 有章，其它科只有一章、`chapter` 是空串；没有该科就是空数组）、`GET /bank/questions/{id}`（`{question, section}`，`section` 带完形 / 阅读 / Part B / 翻译的材料和说明、不带小题，同样没有答案，作废的题也能取到）、`GET /bank/stats?subject=&by=year|kind|tag|answer&topic=&since=&until=`（返 `{subject, by, topic, since, until, sample: {papers, questions}, total, groups, answers, coverage}`，`sample` 是参与统计的试卷数和题数，`topic` 按 tags 匹配）、`GET /bank/review?verify=&limit=&offset=`、`PATCH /bank/questions/{id}`、`GET /bank/questions/{id}/revisions`（人工修订历史：`{revisions: [{field, old, new, at}]}`，旧的在前；改答案会把 `verify` 一并改成 `manual`，所以一次改答通常留 `answer` 和 `verify` 两条，值没变不记）、`GET /bank/report`、`POST /bank/attempts`、`POST /bank/grade`、`GET|PUT /bank/rubrics/{question_id}`、`GET /bank/assets/{path}`。**列表和试卷详情不带 `answer`/`explanation`/`solution`**，只有作答、批改、review 和 PATCH 返回。统计在 SQL 里聚合：`choice`/`text` 按答案形状（选择题 answer 是下标数组）分，`answers` 是答案字母组合的分布（文本题算「文本」），`coverage` 是每科有哪些年有卷（不受 since/until 影响）。
- 作答：`{question_id, attempt_id, choice?: int|int[], text?, elapsed_ms?, mode?: "practice"|"exam"}` → `{correct, answer, explanation, solution, concept}`。选择题服务端判（多选必须完全一致；单选传了多个、下标越界、题干选项在原图里都是 422，没有参考答案的选择题也是 422）；文本题 `correct=null` 并返回参考答案。`attempt_id` 幂等靠 `concepts` / `quiz_results` 的主键（`tool_call_id = "bank:" + attempt_id`），重复调用返回同样结果、不重复记账。每次作答同时写进库里的 `attempts` 表（同 `attempt_id` 重发不覆盖，写失败只记日志、不影响判分）。有学习存储时概念用题目的 `topic`（空则用科目名），答错进错题本——**只有单选带快照**，多选题只记掌握度（错题本里的快照是单选格式）；文本题没有对错，不记掌握度（主观题要批改用 `/bank/grade`）。
- 作答存档与评分表（`attempts`、`rubrics`，都在题库的 SQLite 里，表在 `bank/schema.py`）：`attempts(id 主键 = 客户端的 attempt_id, question_id, mode, exam_id, choice JSON, text, image_path, elapsed_ms, viewed_answer, correct, score, max_score, grade JSON, created_at)`；`rubrics(question_id 主键, rubric JSON, source, created_at)`，`source` 是 `ai` / `fallback` / `manual`。两张表用 `CREATE TABLE IF NOT EXISTS` 建，老库第一次连上就补出来，不用单独迁移。
- 主观题批改：`POST /bank/grade` `{question_id, attempt_id?, text?, image?, elapsed_ms?, viewed_answer?, mode?}` → `{attempt_id, question_id, score, max_score, correct, evidence, concept, steps, comments, errors, summary, rubric, answer, explanation, solution, image_path}`。只批文本题（选择题 422，让前端走 `/bank/attempts`），文字和图片至少交一样。
  - 评分表就是**采分点清单**：库里没有就让模型按题干（含材料）、参考答案出 2–12 条采分点（`title` 是知识点或论断名、`criteria` 写「答到什么算命中」、每条以 1–2 分为主，10 分的题常见 4–8 条），按比例缩放到题目分值（没有分值按 10 分）后缓存。`criteria` 明确允许同义改写、口语化、顺序不同和正确的自编例子，不写参考答案原文。四类要覆盖：基本原理与概念、重要观点与论断、结合材料的分析（材料关键句 → 原理）、答题结构（只一条通用点）。模型两次都给不出合格清单就按参考答案的要点均分兜底（按 `。；` 和换行切，最多 6 条，`source=fallback`）——批不了比清单粗更糟。`GET /bank/rubrics/{question_id}` 没有就 404；`PUT` 给 `{rubric?, regenerate?}`，`rubric` 走 pydantic 校验（1–12 条、每条满分 > 0、**分值之和必须等于总分**），存成 `manual`；`regenerate=true` 让模型重出一份（失败 503，不用兜底盖掉人工那份）。
  - 批改按**踩点**算分，不按相似度：模型对每条采分点给 `verdict`（`hit` / `partial` / `miss`）和引用考生原话的 `comment`，**分数由服务端 `grading.point_score` 换算**——`hit` 给满、`partial` 给一半（向上取到 0.5 的整数倍，3 分给 1.5、1 分给 0.5）、`miss` 给 0；对外的 `steps: [{title, score, max, verdict, comment}]` 里 `score` 就是这个换算结果、`max` 是该采分点的满分、`verdict` 是命中程度（前端显示「得分 / 满分」和命中徽标），总和天然不超过总分。模型输出的采分点编号（`number`）漏一条、重复或多出都算这次不合格。判定口径写在 `GRADING_INSTRUCTIONS` 里：同义改写 / 口语化 / 只写正确原理名 / 顺序不同 / 正确自编例子都是 `hit`；只写原理没结合材料、只抄材料没点原理、马原写相邻原理、原理名对没展开是 `partial`；只有答非所问、原理写错并论证相反、政治立场或史实错误才是 `miss`，**禁止按字面相似度判分**，`errors` 也只记真正的错误。`summary` 要说清了几个采分点、最该补哪一条。
  - 批改输出服务端严格校验：采分点编号必须正好覆盖评分表、批注坐标不在 0–1、批注框超出答案图片、错误的 `type` 不在 concept / method / calculation / reading，都算这次不合格，重试一次后 503。`comments` 的坐标是相对学生答案图片的 0–1 归一化框，没有图时只给文字。
  - 掌握度：按得分率 ≥0.8 Good、0.5–0.8 Hard、<0.5 Again，`tool_call_id = "grade:" + attempt_id`（幂等），概念用 `topic`。`viewed_answer=true`（先看了答案）标 `evidence=after_explanation`，只存档、不记掌握度；这个标记**由客户端声明，服务端不校验**（单用户安装，不防自己）。得分率 < 0.5 的写进 `mistakes`：`options=[]`、`answer` / `choice` 都是 `{"text": ...}`，所以 `GET /learning/mistakes` 的 `answer` / `choice` 是 `int | {"text": ...}`（返回结构不变，前端按有没有 `options` 区分怎么显示）。
  - 图片：只收 `data:image/png|jpeg` 的 data URI，解码后超过 8 MB 就 413；存 `bank-assets/answers/<净化后的 attempt_id>-<hash>.png|jpg`（文件名由服务端派生，客户端给的 id 带不出素材目录），响应里给相对路径，前端用 `/bank/assets/{path}` 取。`llm_vision` 关闭时带图批改返回 409（只能交文字）。题干附图（`question.images` 前 2 张、单张 ≤4 MB）也一起以 `BinaryContent` 交给模型。
  - 限流与超时：同一道题两次批改至少隔 10 秒（`app.state.grade_limiter`，`bank/grading.py` 的 `QuestionLimiter` 按题目分键，别的题不受影响），更快返回 429；评分表生成和批改共用 45 秒预算（`grading.GRADE_TIMEOUT`，其中评分表最多 15 秒，超时按要点均分兜底，把预算留给判分），超时 503。同一 `attempt_id` 再请求直接返回存档结果，不调模型、不重复记账；同一个 id 拿来批另一道题返回 422（存档里会出现「A 题的 id 配 B 题的分数」）。
  - 批改的提示词常量在 `bank/grading.py` 顶部（`RUBRIC_INSTRUCTIONS` / `GRADING_INSTRUCTIONS`），口径来自 `docs` 之外的用户材料（政治主观题按采分点给分）：采分点四类、允许同义改写、照抄材料只拿一半、只有答非所问和真错才 miss、中文。模型调用和画板旁观同一套：`services.tutor_agent.model`、`quick_model_settings`（最低思考档）、无工具、无记忆。
- 配置页 `/admin` 底部「题库」：导入报告摘要（每科每年计数、缺答案、解析失败、素材）、前 10 条告警、报告原始 JSON（折叠），顶部写着报告文件的路径和更新时间（`config paths.bank_report.modified_at`），「刷新导入报告」只重新 `GET /config`（拿新的文件时间）和 `GET /bank/report` 再渲染一遍，读失败保留上一次的报告、只在状态行写错误；`bank_ready` 为假时按钮禁用并说明要先在命令行导入。**不提供网页上传题库**（源文件和图片几百 MB，走 `bank.cli import` 更稳）。往下是按 `verify` 读待校对列表，可以改答案（自动置 `manual`）、作废（`retired`）。全部用 `textContent`，点「图」才带令牌取缩略图。下方「主观题评分表」按题目 id 读取、编辑 JSON 后保存（标 `manual`），或「重新生成」让模型重出一份（确认后覆盖，失败 503 不清空原表）。每道待校对的题带「历史」按钮，按需展开人工修订记录（哪个字段、老值、新值、时间；存在题库的 `question_revisions` 表里）。
- 真实导入结论（2026-12-02，qbank 在仓库外，库写在 `backend/data/`）：44 份卷、1710 题，素材 123 张，解析失败 0。政治 11×38=418；数学二 2016–2020 每年 23、2021–2026 每年 22，共 247；英语二 2016–2026 每年 48，共 528；408 11×47=517。缺答案 0 题；408 2017 第 43 题原先缺答案，已用 GitHub 公开详解补上（标 `single_source`）。
- 已知不足：408 2017 第 8 题（早期全量导入时还有 2009-04、2010-03）的选项在原图里，导入时补四个「A（选项见图）」占位，学生看着题图选字母；数学二只有 2016、2017 的数二带 `<fig>` 配图；题干里的图片是 `/bank/assets/` 开头的 Markdown 地址，前端渲染时要补上后端基址；完形 / Part B / 翻译的小题用导入时补的占位题干，正文要把材料的 `{{n}}` 和小题拼起来显示。

## 语义检索（阶段四 4e）

- 用的是**云端 OpenAI 兼容嵌入接口**：`POST {base_url}/embeddings`。配置项在配置页新的一组「语义检索」里，也可以写环境变量：`ASKTOLEARN_EMBEDDING_BASE_URL`、`ASKTOLEARN_EMBEDDING_MODEL`、`ASKTOLEARN_EMBEDDING_API_KEY`、`ASKTOLEARN_EMBEDDING_DIMENSIONS`（默认 0 = 不发 `dimensions`，用服务端默认维度）、`ASKTOLEARN_EMBEDDING_QUERY_INSTRUCTION`（默认空 = 不发）。**地址和模型都配了才启用**；只配一半不报错，按未配置处理（启动、保存都不受影响），`/capabilities.embedding` 为 false。超时固定 30 秒。配置页的说明和 `.env.example` 都写着**题目文本（题干、选项、考点、材料）会发到这个服务**——要不要用第三方接口由用户自己判断。
- **查询侧 instruction 只加在检索的查询上**：`embedding_query_instruction` 非空时，`search()` 把查询拼成 `Instruct: <instruction>\nQuery: <q>` 再算向量；索引侧仍用原样的 `embedding_text`，`text_hash` 里也不含 instruction。所以改它不影响已建好的索引、不用重跑 embed，换一句 instruction 只影响之后的检索。`/bank/search` 和 Agent 的 `semantic_search` 都读这一个值；配置页「语义检索」里的「查询侧 instruction（可选）」可改。
- **用文本嵌入模型，不用 VL / 多模态嵌入模型**：只发文字，`embedding_text` 主动删掉 Markdown 图片，VL 模型在这里收不到图、没有收益，还更贵更慢；中文题库用 `bge-m3`、`Qwen3-Embedding` 或 `text-embedding-3-small` 这类即可。以后真要按图搜题（408 选项在图里、数学配图），另加一路图像向量或把图转成文字描述，不动现有文本这一路。
- 表 `question_embeddings(question_id 主键, model, text_hash, dim, vector BLOB, created_at)`，建在题库的 SQLite 里（`bank/schema.py`，`CREATE TABLE IF NOT EXISTS`，老库第一次连上就补出来）。`vector` 是 float32 小端（`array("f").tobytes()`），**不引 numpy**；换模型或换维度后旧向量留着但不再参与比较（`embedding_vectors` 只取当前 `model`，`_rank` 还会跳过维度不一致的）。
- 代码在 `bank/embeddings.py`：`embedding_text(question, material)` 是纯函数（科目 + 年份 + 题号 + 题型 + 考点 + 题干 + 材料 + 选项文字，去 Markdown 图片和 `$`，截到 1200 字）；`text_hash = sha256(model + "\n" + dimensions + "\n" + text)`，题面、模型或维度变了就重嵌（只改维度不改模型名时，旧向量长度对不上会被 `_rank` 跳过，所以维度必须进指纹）。`OpenAICompatibleEmbedder` 用 `httpx` 发 `{model, input: [...], dimensions?}`，按返回里的 `index` 排序（顺序错会把向量配到别的题上），任何失败都抛 `EmbeddingUnavailable`。
- 建索引：`index_questions(store, embedder, subject?, force?, batch=32, limit?)`。按题目 id 顺序分批（避免一次把 1711 道题全读进内存），跳过指纹没变的，返回 `{embedded, skipped, failed, remaining}`；`remaining = 题数 - 本次看过的题数`。**`limit` 数的是真正嵌了多少**，跳过（已是最新的）不占额度，所以停在中途的调用再调一次会从前面扫过去、把剩下的接着做完（代价是每次从头上扫一遍，1710 道题也就是几毫秒的 SQL 读）。`force` 时每道题都算待嵌（有变化），所以**它不能这样分批**：CLI 里 `--force` 一次做完全部。首次建索引用 `uv run --no-sync python -m asktolearn.bank.cli embed [--subject] [--force]`（读环境变量 + `data/config.json`，每嵌 200 题打一行进度，直到 `remaining` 为 0）；`--force` 全部重嵌（换模型、怀疑旧向量不对时用）。
- 接口（都要访问令牌，题库没导入 404，**没配嵌入 501**）：`GET /bank/embeddings/status` → `{configured, model, questions, embedded, dimensions, last_indexed_at, coverage}`（`dimensions` 是当前配置的向量维度，0 表示服务端默认；`last_indexed_at` 是 `question_embeddings` 里当前 model 的最大 `created_at`，没有就 null；`coverage` 是 0–1 的已嵌 / 总题数，总题数为 0 时 0，保留四位小数）；`POST /bank/embeddings/index` `{subject?, force?, limit? (默认 200，上限 2000)}` → `{embedded, skipped, failed, remaining}`，嵌入服务不可用是 503（不是假装成功）。
- 检索：`GET /bank/search?q=&subject=&limit=10`（`q` 必填、≤200 字；`limit` 1–200）。关键词一路是 `bank.store.search_keywords`（题干 / 选项 / 考点 `LIKE`，最多 50 条，新的卷子在前）；语义一路把 `q` 嵌一次，和该科（或全库）的向量算余弦，取前 50（纯 Python 点积，放线程里跑）。两路用 **RRF** 合并：每路按名次给 `1/(60+rank)`，相加后排序。返回 `{results: [{question: 公开题, score: RRF 分, matched: keyword|semantic|both}], total: 去重后的题数, semantic: bool}`。**结果不带答案**（和列表接口一样）。
- 降级：没配嵌入时一路 `semantic: false`；嵌入服务连不上 / 报错 / 超时，记一条 warning，只返回关键词结果、`semantic: false`，**不会 5xx**。语义一路取的是余弦前 50，没有相似度阈值，所以生僻查询也会带出几道弱相关的题——这是有意的（RRF 让关键词强的结果排在前面），前端和模型都要按 `matched` 和顺序判断，不要把语义结果当必然相关。
- Agent：`search_questions` 行为不变；配了嵌入（且配了题库）才多注册一个 `semantic_search(query, subject?, limit≤10)`，输出和 `search_text` 类似但每条带「相关度」（把 RRF 分按这组结果的最大值归一成 1.00 顶格的相对分，绝对 RRF 值只有 0.02 那种量级，模型读不出好坏），并说明题号要核对。提示词 BANK 段之外另有一段 `SEMANTIC_SEARCH`（只在注册了这个工具时拼入），写明"说清条件用 search_questions，只是描述题意用 semantic_search"。**真题提示词和这几个工具只在题库真的就绪时挂给模型**（`build_services` 里 `bank.ready()` 为真，和 `/capabilities.bank` 同一判据）：没导入题库时不占每轮的 token，模型也不会照提示去搜一个空库。导入题库后要重启后端（或保存一次配置触发热更新）才会出现。
- 配置页 `/admin` 的「语义检索」组：地址、模型、密钥（只写不读）、维度、查询侧 instruction；下面是只读的**索引覆盖率**（`GET /bank/embeddings/status`）：模型、维度（0 写「服务端默认」）、「已嵌入 N / 共 M 题（X%）」加一条原生 `<progress>`（不用内联样式，CSP 不变）、最后建索引时间（没有写「还没有建过」）。「建索引」按 `{limit: 200}` 循环调到 `remaining` 为 0，每批显示本次已嵌题数、剩余和已用秒数；「强制重建索引」（先 `confirm` 说明会重嵌全部题、耗时且再花一次嵌入额度）发 `{force: true, limit: 200}`，同样循环。两道保险防死循环：最多 200 批（4 万题）、最多 30 分钟，另外某批「已嵌 0 题且 remaining 没减少」就停下；中途失败或 503 保留已完成计数并提示再点一次接着做，运行时两个按钮都禁用。还有「测试嵌入服务」（用一句短文本试一次，返回维度数和耗时，`POST /admin/api/test/embedding`）。命令行 `python -m asktolearn.bank.cli embed` 仍然可用。

## 模拟考试（阶段四 4d）

- 表在题库的 SQLite 里（`bank/schema.py` 末尾，`CREATE TABLE IF NOT EXISTS`，老库第一次连上就补出来）：`exams(id 主键, title, subject, kind("real"|"simulated"), paper_ids JSON, blueprint JSON, duration_min, total_score, status("in_progress"|"submitted"|"graded"), started_at, submitted_at, graded_at, score, created_at, observation JSON, board_image TEXT)`，索引 `(subject, status, created_at)`；`exam_questions(exam_id, question_id, number, score, 主键(exam_id, question_id))`；`exam_answers(exam_id, question_id, choice JSON, text, image_path, elapsed_ms, viewed_answer, correct, score, grade JSON, observation JSON, 主键(exam_id, question_id))`。**契约调整**：契约里 `exam_answers` 只有学生的作答，实现里多了 `correct` / `score` / `grade` 三列——交卷判分和批改的结果要按题落下来，成绩页才不用把 `attempts` 再对一遍；这三列只由服务端写，交卷前不返回。`observation` 是学生自己的作答过程（停留、首次作答、改动、画板用量），交卷前只返回本人的记录，不是答案；`exams.observation` 是交卷后模型写的观察，`exams.board_image` 是草稿画板截图的相对路径。老库由 `BankStore.migrate_chapter` 在第一次连接时补这几列（先无锁查列，缺了才 `BEGIN IMMEDIATE` 重查再 `ALTER TABLE`）。
- 组卷（`bank/exams.py`，纯函数、不碰数据库）：四科时长都 180 分钟。`real` 取整份真题卷，题号分值照搬，总分取 `papers.score_total`；`simulated` 拿该科最近一年卷面的题型题数、每单位分值做槽位，从全库非作废**且有答案**的题里抽。抽题单位是「带材料的整块大题」（完形、阅读、Part B 有材料，小题离开材料没法做，必须整块取；题数对不上的同年同类材料块不用），其余一题一个单位。考点权重是近十年（`HISTORY_YEARS=10`）每个考点出过的题数，用最大余数法把槽位数分给考点，再按考点挑题、同考点跨年补；**同题绝不重复**，年份按「用得少的优先」分散。随机种子是 `"<科目>:<最近年份>"`，所以同一份题库重复组卷结果一样。题库里确实没有同类题时宁可少一题（`_pick` 返回 None 就跳过），**绝不编题**。返回的 `blueprint` 写实际抽到的题数、分值、题型、年份和考点分布（`rule` / `questions` / `score_total` / `kinds` / `years` / `topics`，仿真卷多 `source_year`、`subject`、`note`），原样存进 `exams.blueprint` 并在详情里返回。
- 接口（都在 `api/bank_exams.py`，同一访问令牌；题库没导入时 404）：
  - `POST /bank/exams` `{kind, subject, paper_id?}` → 考试。`real` 要 `paper_id` 且科目要对得上（404 / 422）；`simulated` 不需要，题库里没这个科目的题 404、组不出来 409。
  - `GET /bank/exams?subject=&limit=` → `{exams}`（历史列表，按创建时间新的在前，没有答案）。
  - `GET /bank/exams/{id}` → `{exam, sections, answers}`：`sections` 是按卷面顺序分组的大题（同一材料的小题在一起，只带材料和小题，题目用和 `/bank/questions` 一样的公开形状），`answers` 是已保存的作答。`exam.remaining_seconds` 按 `started_at` 算（已交卷 0，超时是负数），`exam.late` 只在交卷后按实际用时判断。
  - `PUT /bank/exams/{id}/answers` `{question_id, choice?: int|int[], text?, image?, elapsed_ms?, observation?: ExamBehavior}` → 这一题的作答。按整题覆盖（反复改就是反复覆盖，同一题只留一行），只传 `choice`/`text`/`image` 里至少一样；没传 `elapsed_ms` 时保留上一次的；没传新图时保留上一张（只改文字不会把图片弄丢）；带 `observation` 时存下这一题的作答过程。图片和批改接口一套限制：只收 `data:image/png|jpeg`、≤8 MB，存到 `bank-assets/answers/`。交卷后 409。
  - `PUT /bank/exams/{id}/observe` `{question_id, observation}` → 204。只记行为、不改作答、分数或批改结果，给「看了但没写」的题用；只检查题属于这场考试，交卷后 409。前端在交卷前对每道看过的题报一次。
  - `POST /bank/exams/{id}/board` `{image}` → `{image_path}`：存草稿画板截图（和答案图片同一套 data URI / 8 MB 限制），记到 `exams.board_image`；交卷后 409。
  - `POST /bank/exams/{id}/submit` 可带 `{board_image?}` → `{exam, pending, unscored, late}`。选择题在服务端判（多选必须完全一致；没作答算 0 分）；没有参考答案的选择题（个别真题缺答案）记 `unscored`、不计分；主观题空着记 0 分，写了进 `pending` 等批改。`exam.score` 是**目前已判出的分**（主观题还没批的按 0 算，批完会更新）。`board_image` 一并存成草稿截图。
  - `POST /bank/exams/{id}/grade`：一次批改一题（按题号取第一道「已作答、还没分」的主观题），复用 4c 的 `grading.grade` 和评分表缓存（`bank.rubrics`，该题第一次批改时生成，失败按要点均分兜底），`viewed_answer` 一律 false（考试里没有解析可看）、`mode="exam"`；题干附图照旧以 `BinaryContent` 交给模型，图片答案在 `llm_vision` 关闭时 409。结果写进 `attempts`（`id="exam:<exam_id>:<question_id>"`，重批幂等）同时写进 `exam_answers`，返回 `{exam, graded, pending, remaining}`；`remaining` 到 0 时 `status=graded`。
- 考试也更新掌握度与错题本（`api/bank_exams.py`）：成绩页仍只读 `exam_answers` / `attempts`，学习记录是额外一层，不重复计分。交卷时对**每道已作答的选择题**（没作答的等于跳过，不记）按题库答案判分后调 `learning.record_quiz(tool_call_id="exam:<exam_id>:<question_id>", concept=题目 topic（空则科目显示名）, correct, elapsed_ms, snapshot=...)`：答错的单选题带 `QuizSnapshot` 进错题本，多选题答错只记掌握度（快照是单选格式）。逐题批改完同样用这个 `tool_call_id` 记一次，`rating` 用 `grading.outcome(score, max_score)[1]`，得分率 < 0.5 时带 `TextMistake`（题干、参考答案、学生文字或「（只交了图片）」、批改 summary）进错题本。学习存储关闭、写库失败只记日志，不影响接口；幂等靠 `record_quiz` 的主键（交卷只能交一次，批改过的题不再进 `pending`）。**交卷时没有待批的主观题（全选择、主观题都空着）会直接标成 `graded`**，不会永远显示「待批改」；逐题批改也走 `app.state.grade_limiter`（键是 `考试 id:题目 id`），连点返回 429。`ExamStore` 挂在 `BankStore` 上只建一次（按请求新建会每次都跑建表和迁移、抢写锁）。
  - `GET /bank/exams/{id}/result`（交卷后才可看，未交卷 409）：`{exam, score, total_score, choice_score, choice_max, text_score, text_max, by_kind, by_topic, compare, timing, mistakes, pending, unscored, observation, behaviors}`。`compare` 是本次各考点的题数/占比和近十年真题同考点的题数/占比、以及该考点丢了多少分（没批完的主观题按满分算），按丢分降序；`timing` 是每题 `elapsed_ms` 的合计、作答数和平均值；`mistakes` 是失分题（含空着没答的），带正确答案、解析和参考答案——**只有成绩和导出（已交卷）会返回答案**。`observation` 是模型写的行为观察（还没生成时 null），`behaviors` 是每题上报的行为（没上报的题不出现）。
  - `POST /bank/exams/{id}/observation` `{regenerate?: bool}` → `{text, generated_at}`：交卷后让模型根据每题行为、作答和得分写一段观察，存进 `exams.observation`，并在开了记忆时追加一条 `kind=habit` 的记忆（前缀「模拟考试观察（卷名）：」）。已经生成过就直接返回，只有 `regenerate=true` 才重写；模型报错 / 超时 503；未交卷 409。
  - `DELETE /bank/exams/{id}` → 204，连 `exam_questions` / `exam_answers` 一起删。
- 答案隔离：交卷前的所有返回（创建、列表、详情、保存作答、交卷）里不出现 `answer` / `explanation` / `solution` / `correct` 字段；`tests/test_bank_exams.py` 逐个接口递归断言。`GET /bank/exams/{id}/export.docx?answers=1` 也在交卷前 409。
- Word 导出（`bank/export.py`，`python-docx==1.2.0`，已写进 `pyproject.toml`）：标题、科目/时长/总分、按大题的标题和材料（完形正文的 `{{n}}` 换成下划线）、题号题干选项、题干附图嵌入（一张坏图跳过，不让整份失败）、答题卡页（题号 + 空的作答格）、`?answers=1` 时的答案与解析页（"参考答案"字样，选择给字母）。公式按 LaTeX 原文（`$...$`）放进文字，不渲染；中文字体不写死，用默认样式；PDF 由前端打印视图生成，后端不做。文件名 `exam-<id>.docx`。真实题库四科仿真卷导出 51–755 KB（408 图多）。
- 已知不足：整场考试要前端一题一题调 `grade`（后端不批量批，符合"一次一题看进度"的约定）；没有参考答案或选项在原图里的题只能不计分；仿真卷只在同一科目里抽题（不跨科拼卷）；没有考试时长中途修改、没有作废题重算（`retired` 在组卷时就排除了）；打印的答案卷只覆盖成绩页给出的失分题（接口不返回整卷答案，整卷答案用 Word 导出）；iPad 端的导出保存和打印回退在 Windows 上无法验证，没有在真机上看过。

## 作答过程观察（阶段五）

- 目的：交卷后不只给分，还能看到「哪题停留久、什么时候才开始写、改了什么、草稿怎么用、失分集中在哪里」，并把这些结论记进长期记忆，之后的讲解和学习分析可以接着用。用户明确说过不需要考虑「越界监控」的顾虑；只采集作答过程，不采集输入框以外的东西。
- 行为数据 `observations.ExamBehavior`（`bank/observations.py`）：`view_ms`（前台停留）、`first_input_ms`（第一次动笔距第一次看到题）、`input_ms`（第一次到最后一次动笔）、`edits`（选项 + 文字 + 图片的改动次数）、`choice_changes[{at_ms, choice}]`（每次改成了什么）、`text_changes[{at_ms, length, text?}]`（按保存节奏留最近 40 次，`text` 截到 300 字；不逐键存）、`focus_away`（切题 / 切后台）、`board_used` / `board_strokes` / `board_ms`。全部有 `ge` / `le` 限制，`extra="forbid"`；列表按最近 100 / 200 条裁剪，防止前端卡住或重复上报把一条记录撑大。前端的 `lib/examBehavior.ts` 是纯记录器，切换题目 / `visibilitychange` 时进出，测试覆盖停留、首次作答、改答轨迹、切后台和画板。
- 考试成绩页的「分析我的作答」走 `POST /bank/exams/{id}/observation`：`observations.build_prompt` 把卷面、每题行为、作答和得分拼成纯文本（不含答案原文以外的敏感内容），`observations.generate` 用 `services.tutor_agent.model` 单轮、无工具、无记忆、`quick_model_settings` 最低思考档、30 秒超时；失败抛 `ObservationUnavailable` → 503。草稿画板截图只在 `llm_vision` 打开时以 `BinaryContent` 交给模型，读不到或格式不对就当没有。
- 生成结果同时存 `exams.observation`（`{text, generated_at}`），并在记忆开着时 `memory.add_note(..., kind="habit")`（正文最多 480 字）；写记忆失败只记 warning，不影响返回。记忆每轮注入，所以之后的对话会自然带上「这个学生模拟考时…」的印象。
- 前端：考场每道题一页，切题 / 切后台会累计停留，选择题和文字改动随 `PUT answers` 的 `observation` 一起上报（800ms 防抖），交卷前再对每道看过的题 `PUT observe`（尽力而为，失败不挡交卷）。草稿画板是考场里的全屏轻量画布（`components/exam/ExamBoard.tsx`，白纸、撤销、清空，`prepareImage` 压成 JPEG），收起时把截图和笔数 / 时长记到当时那道题；交卷时把最后一版截图随 `submit` 的 `board_image` 交上去。成绩页在批改完成后自动生成观察，失败或想重写时用「分析我的作答 / 重新分析」。

## 真题题库前端（阶段四 4b / 4c / 4d）

- 入口：侧栏底部「真题」（`corner` 在「我的学习」「笔记本」旁边，`/capabilities.bank` 为真才显示），右侧 `Drawer` 宽 `min(560px, 100vw)`（宽窗口抽屉头有「全屏显示」切换，偏好 `bankMode`，全屏时 100vw、内容居中 820px；窄窗口本来就铺满），四个页签：练习 / 试卷 / 模拟考 / 规律。代码在 `components/BankPanel.tsx`（面板与筛选）、`BankQuestion.tsx`（一页真题的作答）、`BankExamPanel.tsx`（模拟考的新建与历史）、`components/exam/`（考场、成绩、批改、打印）、`BankStatsView.tsx`（规律）、`BankParts.tsx`（题干、选项、材料、题图等零件）、`BankCard.tsx`（聊天里的真题卡），接口封装在 `lib/bank.ts`、`lib/bankStats.ts`、`lib/bankExam.ts`、`lib/bankGrade.ts`，图片缓存在 `lib/bankAssets.ts` + `hooks/useBankAssets.ts`（blob 地址，不归 `bankCache` 管），样式在 `src/styles/bank.css`、`bank-layout.css`（抽屉布局、贴底条、全屏、页签动画）、`bank-stats.css`、`bank-exam.css`。`BankPanel` 只管状态与页签，筛选在 `BankFilters.tsx`（宽屏 Segmented + Select；窄于 560 是摘要行 + 底部面板胶囊）、试卷列表在 `BankPapers.tsx`、搜索在 `BankSearchList.tsx` + `hooks/useBankSearch.ts`、规律页年份范围在 `StatsRangePicker.tsx` + `lib/statsRange.ts`。通用零件：`Loading.tsx`（菊花 / 骨架 / 盖层，见 DESIGN.md 第 10 节；**全 app 的加载指示都用它，不要再写 antd `Spin`**）、`BottomSheet.tsx`、`ChipGroup.tsx`、`NumberStrip.tsx`（横滑题号条 + 「全部」面板）。
- 只读缓存（`lib/bankCache.ts`）：题库导入后是静态的，切页签、重开抽屉、再点同一道题都没必要重新问后端。`ReadCache` 是带 TTL 的进程内 Map（`TTL_MS` 5 分钟，改这一个常量就够），同 key 的并发请求共享同一个 promise；只缓存**只读**接口——`papers:<科目|*>`（试卷列表）、`paper:<id>`、`question:<id>`（题目详情，`loadPage` 也走它）、`topics:<科目>`、`stats:<科目>:<维度>`、`heat:<科目>`（热力图整份结果，它一次要发二十来个请求）。作答、批改、考试、搜索（`/bank/questions?q=`、`/bank/search`）一律不缓存——抽题和搜索本来就要每次不一样。失败**不缓存**（下一次调用重新取，失败后重试就能恢复），旧值留在 `peek` 里给兜底用。传了自定义 `request`（测试、特殊客户端）就不进缓存。缓存随页面存活，`cachedRead` 的 key 带当前后端地址和令牌（令牌只进内存），换服务器 / 换令牌会自动落到新的 key，不会串数据；`bankCache.clear()` 仍可手动清。面板在刷新失败时保留上一次的列表、只加一句「题库读不出来」的提示，不会把已经显示的内容清空。
- 练习页签：科目（Segmented）+ 搜索框 + 年份 / 题型 / 考点下拉（年份取 `/bank/papers`，考点取 `/bank/topics`，换科目时连搜索词一起清空）。408 的考点在 `Select` 里按章分组（`lib/bankStats.ts` 的 `topicGroups`，空章写「未分章」），其它科平铺；每章最多列 `TOPIC_LIMIT`（30）个考点，选中后仍按 `topic` 参数查题（后端按 tags 匹配）。搜索框防抖 300ms：`capabilities.embedding` 为真时调 `/bank/search`，否则调 `/bank/questions?q=`；结果替换练习列表上方的一块（每条带「关键词 / 语义 / 关键词 + 语义」徽标），点一条 `loadPage` 打开这道题、接在 `walk` 后面，清空搜索词就回到随机抽题；没有命中给一句说明。「随机一题」先发 `limit=1&offset=0` 拿总数再随机 offset（`drawQuestion`），抽过的题按顺序留在 `walk` 里，左右方向键往回翻；Enter 提交（焦点在输入框时不抢）。试卷页签列出全部试卷（`/bank/papers` 不带科目），点年份取整卷，`pagesOf` 把卷子拆成一页一题（完形 / 阅读 / Part B 整节一页），底部题号条（`NumberStrip`）和练习页的操作条（上一题 / 下一题 / 问问 AI / 收藏）都是贴底的半透明条，含安全区；做过的题号打勾。练习和试卷页、考场的题目支持左右滑动翻页（`hooks/useSwipe.ts` + `lib/swipe.ts`：跟手、过阈值翻页、文本框和图片区不触发；手指一横过来就锁住方向，之后纵向漂移和松手回弹都不改判，判定按最远划到的那一点、速度取最后 120ms，横向意图一成立就用非 passive 的 `touchmove` 拦掉原生滚动，所以不会出现「左滑一点被当成下滑」；`QuestionPage` 新增 `enter` / `turning` 控制进入动画）。练习和试卷两页签的作答结果存在面板的 `results` 里（按题目 id），所以切页签回来还看得见；两页签同时挂载，`QuestionPage` 的 `active` 为假时不绑方向键，免得一次翻两处。
- 成组作答：完形（20 空）和 Part B（41–45）的材料里 `{{n}}` 用 `markBlanks` 渲染成【n】，小题排成「第 n 空 + 选项」的紧凑一行；Part B 的 A–G 选项在页首列一次，每行只点字母。一次提交按题逐个 `POST /bank/attempts`，每道题各有一个 `attempt_id`（`newAttemptId`），提交后显示对错、整组得分和参考解析。
- 选择与文本题：单选点一下就交，政治多选勾选后点「提交这一组」；文本题（数学填空/解答、政治分析、英语翻译/作文）是 textarea + 提交，后端回 `correct: null`，页面标「文本题没有自动判分」，给出参考答案和解答，下面就是 AI 批改入口。对错一律以服务端为准（答案不下发到列表和详情）。
- 答案只在服务端：`/bank/questions`、`/bank/papers/{id}`、`/bank/questions/{id}` 都不带 `answer`，只有作答返回；错题进错题本、答对答错进掌握度由后端按 `attempt_id` 幂等记账，前端不另造 id。
- 题图：题干里 `/bank/assets/…` 的 Markdown 图片和 `images` 里的配图都要带访问令牌，`<img>` 带不了请求头，所以 `AssetCache` 用 `fetch` 取成 blob 地址（上限 50 张，引用计数，换出时 `revokeObjectURL`），`useBankMarkdown` 在渲染前把地址换掉，取不到时留一句「题图没能加载」。408 的选项在题图里的那种题（`A（选项见图）` 占位）照常按 A/B/C/D 作答。
- 聊天里的真题卡：模型调 `ask_bank_question`（入参 `{question_id, concept?}`）时，`messages.ts` 把它当成独立 `card` 块（不进思维链），`BankCard` 按 id 取题、作答后 `addToolOutput({choice, elapsed_ms})`（多选是下标数组）或 `{skipped: true}`，`resumeTrigger` 认它、没答就发新消息算跳过（`ASKING_TOOLS`）。作答的 `attempt_id` 就是 `toolCallId`（服务端按它幂等），重开历史会话时卡片会拿同一个 id 再问一次后端，把答案和解析取回来显示。`elapsed_ms` 只在这条会话里亲眼看到卡片变成可答时才算。
- 规律页年份范围：顶部一排胶囊（全部年份 / 近 3 年 / 近 5 年 / 自定义…，自定义在底部面板里点起止年）。选择意图（`RangeSelection`）切科目时保留，每科按自己有卷的年份解析成具体 `since / until`（`lib/statsRange.ts`）；`loadStatsBundle` 先取不限范围的年份统计拿到覆盖年份，再按范围取其余三份，热力图在前端按范围裁列（不额外发请求）。换范围时旧内容保留、盖 `LoadingCover`，第一次进入才是骨架屏。统计缓存的 key 带范围。
- 规律页：顶部写样本口径（`sample` 由后端给，没有就用覆盖年份数和总题数兜底），少于 2 套卷提示「样本不足，只作描述」；年份覆盖和题型分值用横条，考点 × 年份是 CSS grid 热力图（对前 20 个高频考点各取一页题按年计数），选择题答案分布只写题数和占比。措辞只描述历史分布，不写「选 C 更容易对」。
- 题目标记（`hooks/useQuestionMarks.ts` + `lib/bank.ts` 的 `fetchMarks` / `putMark`）：操作条上收藏星和「不确定」两个图标按钮（`aria-pressed`），一题只留一个标；题号条（`NumberStrip`）上标过的题带小标记（已答的勾仍优先），练习页筛选多一个「标记：收藏 / 不确定」。标记不进 `bankCache` 的读缓存，写完就地更新并重取。
- 按掌握度挑题：练习页筛选行有「推荐：我的薄弱点」开关，打开后随机一题和列表改走 `/bank/recommend`（带上已抽过的题做 `exclude`），上方写口径「按你的薄弱和到期考点挑题：X、Y」；接口说 `fallback` 时写「还没有足够记录，已随机挑题」。开关打开时年份 / 题型 / 考点筛选置灰（它们不参与挑题）。
- 草稿纸（`components/DraftBoard.tsx`，样式 `styles/draft-board.css`）：练习页和试卷页的题目操作条上有一颗草稿按钮（`aria-label="打开草稿纸"`，图标按钮，别再加文字挤爆贴底条），打开白纸画板（默认半屏浮在底部，题目还露在上面；头部可展开全屏，撤销 / 清空 / 收起，Esc 只关画板）。笔迹按草稿 key 存在 `BankPanel` 里（练习一块、每份卷各一块），翻页、换题、收起草稿都不丢；关掉抽屉会收起画板但不丢笔迹；关掉应用才清。画布算法在 `lib/ink.ts`（`BoardStroke` / `drawStrokes` / `INK_WIDTH`），考场草稿 `ExamBoard` 也用它，但考场那份自己管截图、笔数和时长。
- 试卷页记住位置（`BankPapers` 的 `positions` ref）：翻到第几题就记下来，回列表再进同一份卷接着上次那页；草稿纸同理按卷分开。
- 英语阅读的版式：文章不再压在题目上面。`QuestionPage` 外面套 `.bank-reader`，只有 `section.kind === "reading"` 加 `is-reading`：宽屏（CSS 容器查询 `@container (min-width: 760px)`，判断的是面板宽度不是窗口宽度）摆成两栏，左栏文章 `position: sticky` + 自己的滚动、最高 66vh，右栏是题目和选项；窄屏一次只显示一块，右下角一颗「去答题 / 看文章」胶囊切换（`is-open` 控制）。完形和 Part B 不加这层：正文和空格要一起看。`.bank-question` 上设了 `container-type: inline-size`，改这块时别再给同一元素设 `contain` 之类会改变宽度计算的东西。
- 起手按钮：「刷一道真题」（`BANK_PROMPT`）排在复习、制定计划之后、模拟考之前，最多三个，没有题库时不出现；「做一套模拟考」是界面动作（`open_exam`），直接落到真题抽屉的模拟考页签，不发给模型。
- 已知未做：仿真卷的组卷口径还只在后端，前端不给调题型题数；草稿纸不进本机存储（关掉应用就没了）。

## 主观题批改界面（阶段四 4c 前端）

- `components/exam/BankGrade.tsx` 挂在每道文本题下方（练习、试卷两页签都有）：文字取输入框里的作答，也可以选一张答案图片（`lib/images.ts` 的 `prepareImage` 压到长边 1600、JPEG）。「AI 批改」调 `POST /bank/grade`，`attempt_id` 用 `newAttemptId()` 且在重试时沿用同一份（服务端幂等），`viewed_answer` 由父组件给：已经点过「提交」看过参考答案就是 `true`，界面标注「已看参考答案，不计入掌握度」。批改可能等几十秒，有「取消」按钮（AbortController）；最长 45 秒由后端超时。
- 结果在 `components/exam/GradeReport.tsx`：总分 / 满分、得分率、采分点表（每条得分 / 满分 + 命中 / 部分命中 / 未命中 + 评语）、第一处错误（错因标签：概念 / 方法 / 计算 / 审题）、批改总结、参考答案与解答。答案图片用 `useBankAsset` 取成 blob 显示，`comments` 里坐标齐全的批注按 0–1 归一化框叠加成半透明框，点框展开这句话；缺坐标的批注在下面按条列出来。
- 「再试一次」清掉结果和图片、换一个 `attempt_id`，并通过 `onReset` 让父组件把参考答案收掉、回到可作答状态；「问问 AI」把题干、我的作答、每条采分点的判定和错因拼成 `gradeDiscussionPrompt` 预填进新会话（不自动发送）。
- 批改接口的分数由服务端按命中程度换算（`hit` 满分、`partial` 一半、`miss` 0），前端只显示，不自己算分；`correct` 只用来给「这次过了 / 还没过」。

## 模拟考试界面（阶段四 4d 前端）

- 入口：真题面板第四个页签「模拟考」（`BankExamPanel.tsx`）。上半是新建：科目 Segmented + 整卷真题（该科年份下拉，`paperOptions` 按年新的在前）/ 仿真卷（只显示组卷口径与 180 分钟，不选卷）；「开始考试」调 `POST /bank/exams`，成功后立即进考场。下半是历史（`GET /bank/exams`）：状态标签（未交卷 / 待批改 / 已批改）、分数、日期，「继续考 / 看成绩」打开同一场考试，删除带确认。
- 考场 `components/exam/ExamRoom.tsx` 是全屏浮层（`position: fixed`，按 `--vv-top` / `--vv-height` / `--safe-*` 摆放，z-index 1100，`role="dialog"`）：顶部标题、已答数、保存状态、倒计时（`hooks/useExamCountdown`，只在窗口可见时递减，最后 5 分钟变红）、交卷、退出；题号条按题列出（当前 / 已答 / 已标记），点题号跳转，「上一题 / 下一题」和左右方向键都能翻（焦点在输入框时不抢）。每道题一页，材料属于它所在的大题（完形正文的 `{{n}}` 渲染成空位），主观题是 textarea + 可选答案图片，全程不显示对错和答案。
- 作答即保存：选择题点选、文本输入都先写本地状态再按 800 毫秒防抖 `PUT /bank/exams/{id}/answers`；切题、交卷前强制 flush，flush 失败会把待存项放回队列并提示。`elapsed_ms` 按每题实际停留时间累计。`lib/examBehavior.ts` 同时记录每题的停留、第一次动笔时间、改动次数和选项 / 文字变化，随这次保存的 `observation` 上报；交卷前再对看过的题 `PUT /bank/exams/{id}/observe`，漏报不挡交卷。刷新或断线后重新打开这场考试，从 `GET /bank/exams/{id}` 恢复作答和剩余时间；窗口切回前台时用服务端的 `remaining_seconds` 校准（交卷是否超时以服务端 `started_at` 为准）。
- 软键盘与作答框：作答框在题目下面时，软键盘一出来 iOS 会为了露出它去平移整个页面，外壳再按平移量补偿，两边来回追，整页被顶上去（用户在 iPad 上见过：只剩底部的「上一题 / 下一题」）。所以触屏上（`pointer: coarse`）作答框一获得焦点，`bank-exam.css` 就用 `:has(textarea:focus)` 把它排到 `.exam-main` 最上面、框高封顶为可见区的 40%，`ExamRoom` 同时把 `.exam-main` 滚回顶部：键盘弹出前它就已经在将来的可见区里，系统不用平移（依据：Safari 不会为上半屏里的输入框平移视口）。这一步只在 Windows 上验证了样式和滚动归零，**要在 iPad 上看**：点作答框，页面不动、框在键盘上面；若仍被顶，需要抓 `visualViewport.offsetTop` / `innerHeight` 的实际值再定。
- 草稿画板（`ExamBoard.tsx`）：考场顶部「草稿」打开全屏白纸画布，笔 / 撤销 / 清空；收起时导出 PNG、压缩成 JPEG，并把这屏的笔数和耗时记到打开它时那道题。交卷时把最后一版截图放进 `submit` 的 `board_image`，成绩页观察只把它交给能看图的模型。
- 交卷：确认弹窗写未答题数，`POST .../submit` 先判选择题，然后对 `pending` 里的主观题逐题调 `POST .../grade`，浮层上显示「第 n / N 题」和进度条（条宽封顶 320px，不拉满整屏）；中途失败也进成绩页，并提示「可以稍后在成绩页继续批改」。
- 成绩页 `components/exam/ExamResult.tsx`（样式 `styles/exam-result.css`，子页在 `ResultOverview` / `ResultAnalysis` / `ResultMistakes` / `ResultObservation`，更多菜单 `ResultMenu`，折叠与条形项 `ResultParts`，纯函数和分页常量 `lib/examResult.ts`）是分页的：头部固定（返回 / 卷名可换行 / 「更多」）、下面一条 `Segmented` 页签（总览 / 分析 / 失分题 N / 观察），一次只渲染当前页（切页淡入 + 6px 位移，按页记住滚动位置）；`tab`（下标，见 `RESULT_TABS`）和 `onTabChange` 可受控，滑动切页也走它（`hooks/useSwipe.ts`：左右划翻页签，第一页 / 最后一页不跟手，「更多」面板打开时停用）；可选 `onAsk` 接失分题上的「问 AI」（经 `ExamSession` 透传，模拟考面板和试卷历史都接了，没接就不显示按钮；收到后 `BankExamPanel` / `ExamHistory` 把这场考试的 id 一起交给 `App`，用来开快捷提问并留回去的入口）。总览：总分大字、选择 / 主观分、总用时与平均每题、三条可点跳页的要点（丢分最多的考点、失分题数、用时最久）、未批完时顶部突出的「继续批改」、底部「再考一次」；分析：分题型、分考点（按丢分降序，前 6 项外收进「展开全部 N 项」）、与近十年真题的对照（每个考点两行：名字 / 本卷占比、近十年占比、丢分，不用表格）；失分题：每题一张默认折叠的卡片，点开才渲染题干、题图、**原题的选项**（`MistakeOptions`，正确答案打勾、学生选错的打叉，和作答时同一套 `.bank-option` 配色，只读）、你的作答、正确答案、解析；观察：AI 观察（没有时是居中的「分析我的作答」主按钮，已有时标题行右侧的文字按钮「重新分析」，生成中行内转圈，失败在页内给带「重试」的提示条）和每题用时（用时从长到短，每项下面一行停留 / 开始作答 / 改动 / 切走 / 草稿）。考点名完整换行显示，不用省略号；条用 `scaleX` 生长，折叠用 `grid-template-rows`。打印试卷 / 打印答案与解析（先弹确认，说明答案卷只含失分题）、导出 Word（`?answers=1` 可带答案）、再考一次、删除（面板里二次确认）都收在「更多」底部面板里，处理函数没变。
- 快捷提问与回成绩（`components/QuickChat.tsx`，状态在 `App.tsx`）：真题练习页和成绩页的「问问 AI / 问 AI」不再跳到主界面，而是在右下角浮一个 440×680 的小对话（portal 到 body、z-index 1250，压在抽屉和考场上面）。它是一次性的：`sessionId` 只用来派生后端的会话头，`onPersist` 是空函数，关闭即毁，**不写本机历史、不进会话列表**。右上角「全屏」才去主界面——把已经聊出来的消息交给 `App`（`continueQuick`），新建一个正常会话并 `history.save` 立刻进列表，同时关掉真题 / 笔记本 / 学习抽屉和试卷历史面板（`views:reset` 只收左侧抽屉，右侧的要自己关）。从成绩页来的会留一颗「回试卷成绩」（`.exam-return`，浮在输入框上方），点它由 `App` 直接渲染 `ExamSession`，不经过真题抽屉，所以不会先闪一下面板。
- 模拟考的浮层挂在 body 上：`BankExamPanel` 收到 `active={open}`，只有抽屉开着才把 `ExamSession` `createPortal` 到 body（关掉抽屉就收起，重开时从第一帧就是考场 / 成绩页，不会先把模拟考列表露出来）。`ExamSession` 自己 import `bank-exam.css`，所以在 `App` 这一层单独渲染时样式也在。
- 导出 Word（`lib/bankExam.ts` 的 `downloadExamDocx`：带令牌 fetch `export.docx` → `lib/saveFile.ts` 的 `saveFile(blob, 文件名)`，文件名 `exam-<id>.docx` / `exam-<id>-answers.docx`）：浏览器走 `<a download>`（提示「已开始下载」）；Tauri（`inTauri()`）的 webview 不处理 blob 下载（iOS 的 WKWebView 上点了什么都不发生，macOS 也会被拦），所以走 `@tauri-apps/plugin-dialog` 的 `save()` 选位置 + `plugin-fs` 的 `writeFile` 写入，写完用 `stat` 核对大小；iOS 的保存面板是「把应用文档目录里的占位文件移到你选的位置」，往返回的路径写入可能无效且不报错（plugins-workspace #2089），大小对不上就改写进应用的「文档」目录（`Info.ios.plist` 打开了 `UIFileSharingEnabled` 和 `LSSupportsOpeningDocumentsInPlace`，在「文件」App 的 AskToLearn 文件夹里能看到）。取消保存只提示「已取消保存」，失败弹 `message.error`（「没能保存文件：原因」），成功弹 `message.success` 说明存到了哪里；成绩页的提示一律用 antd `message`，不放在页面顶部的 Alert 里（按钮在页面底部，看不见）。`SaveEnv` / `NativeFiles` 可注入，测试里替换。
- 打印 `components/exam/ExamPrint.tsx`：用 `createPortal` 生成 `.exam-print`（屏幕上 `display: none`），`@media print` 里只留它、隐藏应用外壳；内容是试卷（大题、材料、题干、选项、题图，用现有 `Markdown` 渲染公式）、答题卡（题号 + 我的作答）、交卷后可选「答案与解析」。挂载后等 800 毫秒（公式、图片渲染）再调 `lib/print.ts` 的 `requestPrint`（`window.print()` + 监听 `beforeprint`：iOS 的 WKWebView 里 `window.print()` 不弹窗也不报错，wry 的 `print()` 在 iOS 上也是空操作，所以只能看事件有没有触发），`afterprint` 时拆掉视图。三个回调（`onStarted` / `onUnsupported` / `onDone`）在组件里用 `useStableCallback` 稳住，父组件重渲染不会重置 800ms 定时器。弹不出系统打印（`onUnsupported`）时成绩页提示「这台设备打不开系统打印」并自动改为导出 Word（答案卷对应含答案的 Word），点打印后在对话框出来前显示「正在准备打印…」。已经删掉原先屏幕上从来看不见的「打印 / 关闭」工具条。**答案卷只有成绩页给出的失分题**：接口不返回整卷答案，要整卷答案用导出 Word（`?answers=1`）。
- 个人资料「复查回看 → 试卷历史」（`components/profile/ExamHistory.tsx`）直接读 `GET /bank/exams`，点一条就打开同一个 `ExamSession`（未交卷进考场、已交卷进成绩页），成绩页失分题的「问 AI」打开快捷提问（带上这场考试的 id，全屏时能留下回去的按钮）；后端没有题库时只给一句说明。
- 错题本兼容主观题（`lib/mistakes.ts`、`components/MistakeReview.tsx`）：批改产生的错题 `options` 为空、`answer` / `choice` 是 `{"text": …}`，卡片按「题干 / 我的答案 / 参考答案」三块 Markdown 显示，不显示「再做一遍」；「再批一次」先用 `findQuestionId` 按题干前 30 字在 `/bank/questions?q=` 里找回题目，再通过 `App` 的 `bankTarget` 打开真题抽屉、预填学生答案，批改页里点「AI 批改」即可。
## 前端渲染约定

- 回答的 Markdown 一律用 `markstream-react` 渲染，不要换回 `react-markdown` 一类方案。封装在 `components/Markdown.tsx`。
- `final` 必须传：流式输出中为 `false`（未闭合的公式、代码块按"仍在输入"处理，不会闪出 `$` 或反斜杠原文），结束后为 `true`。取自 AI SDK 文本片段的 `part.state`。
- `htmlPolicy="escape"`：模型输出里的 HTML 当文本显示，不当标签执行。不要放宽。
- 需要显式引入 `markstream-react/index.css` 和 `katex/dist/katex.min.css`。代码块依赖 `stream-diffs`，公式依赖 `katex`，都是 peer 依赖，不能删。
- `markstream-react` 原生支持 `$...$`、`$$...$$`、`\(...\)`、`\[...\]`。已知限制：`\[...\]` 夹在一行文字中间时不会当作公式（反斜杠被吃掉，显示为 `[ ... ]`），单独成行时正常。系统指令要求模型用 `$` 和 `$$`。
- 公式是异步加载 KaTeX 渲染的，`renderToStaticMarkup` 的单元测试只能检查"识别为公式节点"。公式是否真的画出来，要在浏览器或 Tauri 窗口里看。
- 代码块和 Mermaid 不用 markstream 自带的实现，在 `Markdown.tsx` 里用 `setCustomComponents("chat", { code_block, mermaid })` 换成 `@ant-design/x` 的 `CodeHighlighter` 和 `Mermaid`：`CodeHighlighter` 要传 `prismLightMode={false}`（轻量模式只认完整语言名，`js`、`py` 这类别名认不出），深色用 oneDark；围栏没写语言的当纯文本（`.code-plain`）；`Mermaid` 从 `@ant-design/x/es/mermaid` 懒加载（体积大），图表没写完（流式中）时先当代码显示。markstream 在 `.markdown` 里重定义了 `--border`，自己写的描边用 antd 的 `--ant-color-border-secondary`。
- 明暗从 `DarkModeContext` / `useIsDark()` 取（`App` 提供，值来自设置里的"跟随系统/浅色/深色"），传给 `isDark` 和代码高亮、Mermaid。
- `App.css` 里覆盖了 markstream 根节点的 `content-visibility: auto` 和 `contain-intrinsic-size: 800px 600px`。不覆盖时，消息里首个文字出现的那一帧会被撑高到 600px 再收回。升级 `markstream-react` 后检查这条覆盖是否还需要。
- 生产包较大（单个 chunk 超过 1 MB；Mermaid 和各语言的高亮都是按需懒加载）。桌面端从本地加载，影响不大；以后做 iPad 或远程部署时再考虑拆包。

## 前端界面约定

- **改界面前先读 `docs/DESIGN.md`**：这一轮把 iOS 的设计语言固化成了 `App.css` 里的一组 tokens（颜色 / 文字层级 / 圆角 / 间距 / 阴影 / 动效曲线与时长）、层级规则、触控与动效规则、材质和 iPad 约束，以及「新增界面怎么沿用」的清单。新样式从这里取变量，不要在组件里写死颜色、圆角或时长。
- UI 组件库已定：`antd` 6 + `@ant-design/x` 2（用户选的）。布局和表单用 antd；AI 相关组件用 x：`Conversations`（会话列表）、`Bubble`（消息）、`Sender`（输入框）、`Welcome`（欢迎页，不放建议问题）。
- 深色模式：设置里可选"跟随系统/浅色/深色"（默认跟随，`prefers-color-scheme`），`hooks/useDarkMode` 算出最终明暗；antd 用 `theme.darkAlgorithm`，自定义颜色走 `App.css` 的 CSS 变量，`<html data-theme>` 由 `App` 同步。不要新增直接写死颜色的样式。
- 设置（`components/SettingsView.tsx`，样式在 `src/styles/settings.css`，由组件 import）：iOS「设置」式的分组列表，顶部一张个人资料卡（点进个人资料页）。宽窗口（≥ 900）是居中卡片、左边列表右边详情；窄窗口铺满可见视口，列表 → 详情推入式（左上返回、标题居中、Esc 在详情里是返回、在列表里是关闭），导航文字不截断。分组：连接（后端地址、访问令牌、保存 / 测试连接、连接状态、后端能力只读行）、外观（主题、正文字号、显示思考过程）、回答（讲解细度、思考强度（`/capabilities.thinking` 为真才有）、发送快捷键、自动朗读、朗读语速）、画板（随消息自动附带、画板旁观（`board_glance` 为真才有））、学习与记忆（个人调查问卷（显示填到哪一步，点开进全屏问卷）、AI 的记忆、我的学习、笔记本，`learning` 为真才有）、本机数据（清空会话）、关于（版本与几行说明）。**改动即时写进偏好**（`updatePreferences`），只有后端地址和令牌要按「保存」：先校验，再交给 `App` 更新配置；首次在 iPad 上启动保存后自动关闭。外壳是 `components/settings/Sheet.tsx`（`role="dialog"`、Esc、关掉后焦点回到打开它的按钮，按 `--vv-*` / `--safe-*` 摆放），分组与行是 `components/settings/Rows.tsx`。新增设置项：在 `SettingsView` 的 `groups` 里加一行，长说明放 `footer`（触屏上看不到 Tooltip，不要用）。
- 个人资料页（`components/ProfilePage.tsx`，子组件在 `components/profile/`）：头卡（首字母头像、目标院校与专业、考试倒计时、阶段 · 科目）→「AI 对你的了解」（`Facts`：画像 7 项，点一下就地编辑，失焦或回车保存，Esc 放弃，空串即清除）→「学习分析」（`LearningAnalysis`：`lib/insights.ts` 取 `GET /learning/insights`，画最近 30 天做题小柱图，显示连续 / 做题天数、30 天正确率、平均用时、未攻克错题、最薄弱与最花时间的知识点；下面是 `GET /learning/analysis` 的 Markdown 和「让 AI 分析一下我 / 重新分析」，`POST` 的 409 / 429 / 503 换成中文提示，接口 404 / 501 时整块显示"这个后端还没有学习分析接口"；问卷的 `updated_at` 比分析新时提示"问卷有更新，建议重新分析一次"，不替用户自动跑）→「调查问卷」一行（问卷状态，点开全屏问卷）→「AI 的记忆」（`MemoryManager`：`/memory` 的笔记按种类筛选（Segmented）、就地改、换分类、删、加、清空）→「复查回看」（行数组 `reviewRows`：错题本、笔记本、答题记录、试卷历史；试卷历史是 `components/profile/ExamHistory.tsx`，探 `GET /bank/exams`，404 / 501 时只说「模拟考试上线后可看」）。`sheet` 状态另有 `{view: "answers"; back?} | {view: "exams"; back?}`，由 `AnswerHistory` / `ExamHistory` 各渲染一个 `Sheet`，`back` 带着进入前的 `focus` / `from`，返回落到原来的个人资料状态（不会丢掉「返回设置」和记忆定位）。问卷打开时也算 `modalOpen`，Esc 只关问卷，不会顺带把画板关掉。学习数据用 `fetchLearning` + `fetchNotes` 一起取，失败显示一句说明；所有修改走 `change()`（失败 `message.error`，之后重读并 `onChanged()` 刷新侧栏摘要）。`focus="memory"` 时打开就滚到记忆那一段。从侧栏进来右上角是「设置」，从设置进来左上角是「返回」（`hooks/useOverlays.ts` 的 `sheet`：`{view: "settings"} | {view: "profile", focus?, from?} | {view: "answers", back?} | {view: "exams", back?}`，返回落点由 `sheetBack` 算）。
- 首次问卷与答题记录（`components/survey/SurveyFlow.tsx`、`components/survey/SurveyField.tsx`、`lib/survey.ts`、`hooks/useSurveyStatus.ts`、`components/profile/AnswerHistory.tsx`、`lib/answers.ts`，样式在 `src/styles/survey.css`）：`useSurveyStatus` 取 `GET /survey` 的状态，`shouldAutoOpen(learning, status, dismissed)` 为真（`status === "none"` 且偏好 `surveyDismissed` 为假）时直接渲染全屏问卷（按 `--vv-*` / `--safe-*` 摆放，`role="dialog"`，Esc = 以后再说）；关掉问卷就把 `surveyDismissed` 写进偏好并刷新状态，之后只能从「设置 → 学习与记忆 → 个人调查问卷」或「个人资料 → 调查问卷」进。第一步渲染 `basics`（服务端静态 7 题），第二步按 `basics-subjects` 的选项换成科目（`subjectOfOption` 把「408（计算机学科专业基础）」换回 `408`）给每科一张卡片，另加一张「基础数学」卡片；「AI 帮我细化」调 `POST /survey/sections`（模型不可用时后端回落静态大纲，卡片上标「静态大纲」），已有的卡片可「重新生成」（`regenerate: true`，id 对得上的旧答案保住）或「跳过这一科」（`DELETE /survey/sections/{id}`）。答案改动 800ms 防抖后整批发 `PUT /survey/answers`（只发改过的 qid，值 `null` 是清除），`cleanAnswer` 先挡掉明显不合格的值，组件卸载时 flush。`scale` 是 0–4 的五档按钮（标签与后端 `SCALE_LABELS` 一致），`single` / `multi` 再点一次取消，`date` 用原生 `<Input type="date">`。完成页的「让 AI 根据这些重新分析我的情况」= `App` 新开会话自动发 `SURVEY_PROMPT`，同时后台 `POST /learning/analysis` 重写一份（失败静默，个人资料里还能手动再来）。答题记录页按知识点（下拉选项来自 `/learning` 的 weak + recent）和对错筛选，用 `before` 游标往下翻、按 id 去重（`at` 只到秒，同一秒的几条会跨页重复），老数据没有快照时显示「这道题的题干没有留下。」；「再做一遍 / 问问 AI」把题干和选项拼成提问预填进新会话（`answerPrompt`，`redo` 不带正确答案）。
- "我的学习"（`components/LearningPanel.tsx`，侧栏底部，带到期数徽标；到期数、徽标、起手按钮都用 `/learning` 的 `due_total`，旧后端没有就退回 `due.length`）只在 `/capabilities` 的 `learning` 为真时出现，右侧 `Drawer`（宽 `min(480px, 100vw)`）。内容：概览（正确率、知识点数、到期数、有 `exam_date` 时"距考试还有 N 天"）、知识点按薄弱 / 到期 / 最近分组（一个知识点只进最靠前的一组；每项带正确率条、「记得约 N%」（`retrievability`，FSRS）、`dueLabel` 的相对时间，可删，删前 Popconfirm）、末尾一行「AI 了解到的你」跳到个人资料（画像和笔记搬去那里了）。所有修改走 `change()`：失败 `message.error` 提示，成功失败都会重读并通知外面刷新。面板打开时才取数据，卸载或关闭时中止请求。页签由外面的 `tab` / `onTabChange` 控制（`App` 的 `learningTab`），个人资料的「错题本」直接落到错题本页签。面板分三个页签「学情 / 错题本 / 计划」（标题带未攻克错题数、今天未完成的计划数，三份数据一起取）：上面说的是「学情」。错题本（`MistakeReview`、`lib/mistakes.ts`）按知识点分组、已攻克折叠；「再做一遍」就地变成选择题，点选后本地立即揭晓并 POST `/learning/mistakes/{id}/answer`（`elapsed_ms` 从展开算起），刚做过的题留在原位不跳去已攻克；「问问 AI」把题干、选项、所选和正确答案拼成提问新开会话。计划（`PlanView`、`lib/plan.ts`）有倒计时和「本月 / 今天（含逾期，逾期在前并带「逾期」标记）/ 接下来 / 其他月份」四组，月计划带 `YYYY-MM` 标签、本月上方写着条数 · 平均进度 · 距月底还有几天；每项是「进度条 + 25% 一步的 −/+ 按钮」（触屏 44pt、键盘可达），勾选走 `done`（100% 自动勾选、取消回 0，由后端换算），可改字、删、自己加；加项时可切「今天 / 这个月」，月计划发 `{day: <月>-01, scope: "month"}`。AI 写的 `evaluation` / `suggestion` 作为一条淡色引用块挂在那一项下面（默认收起，点「AI 评价」展开，没有就不占高度）。`today` 用本地日期传给后端；空状态给「让 AI 帮我制定计划」，有逾期项时多一个「让 AI 重排」（`LearningPanel` 的 `onAsk`，`App` 里新开会话并自动发送）；只有月目标没有日计划时提示可以让 AI 拆到今天。右上角"开始复习"在有到期点时可用：`App.startNew(autoSend)` 新建会话并带上 `reviewPrompt`（前 3 个到期知识点名，常量和规则都在 `lib/learning.ts`）。
- `ChatView.autoSend`：挂载后发一次的首条提问，放在定时器里发，避免 StrictMode 的"挂载 → 卸载 → 挂载"让卸载时的 `stop()` 把刚发出的请求掐掉；`autoSent` ref 防重。欢迎页起手按钮（`MessageList` 的 `EmptyState`，只给空的主会话，子会话 `showWelcome=false` 不显示）也走 `ChatView.send`。按钮由 `lib/learning.ts` 的 `starters()` 决定：「复习到期的 N 个知识点」（`learning` 开着且 N>0）、「制定学习计划」（`learning` 开着、画像有 `exam_date`、计划为空）、「考我一道题」（`quiz`）、「讲讲我没搞懂的」（`learning` 开着且有 `kind=confusion` 的笔记），按这个优先级最多 3 个。数据来自 `hooks/useLearningSummary`：挂载、窗口重新聚焦、一次回答保存后各取一次（`/learning` + `/memory` + `/plan`，不轮询），后端不可用时静默当作没有；同一份摘要还给侧栏的个人资料行和设置顶部的资料卡提供 `goal` / `examDaysLeft`（`lib/learning.ts` 的 `profileCard` 拼头像字和一行摘要）。
- 浮层的状态都在 `hooks/useOverlays.ts`（`App` 只剩派发动作和渲染）：`reduceOverlays` 管互斥关系（阅读器和画板互相顶掉、抽屉一次只留一个、整屏面板和问卷把抽屉收起来），`sheetBack` 管面板的上一层（答题记录 / 试卷历史回个人资料，从设置进来的个人资料回设置），`escapeAction` 按样式里的 z-index（画板 < 阅读器 < 全屏画板 < 面板 < 问卷 < 子会话抽屉）决定 Esc 先关谁——面板、问卷、子会话各自处理 Esc，它们在上面时这里返回 `none`；`focusReturn` 管关掉阅读器 / 画板后焦点回到哪个按钮。首启自动弹的问卷不在状态里，`surveyAutoOpen` 和 `state.survey` 一起算成 `surveyVisible`，否则 Esc 会把下面的画板一起关掉。纯部分有单测（`useOverlays.test.ts`），`App.test.tsx` 用桩后端跑设置 / 个人资料 / 问卷 + 画板的几条路径。
- 会话状态在 `components/ChatView.tsx`：每个会话挂一个实例（`key` 是会话 id），`useChat` 的 `id` 就是会话 id。后端用它经 UUIDv5 派生 OpenCode 会话头，所以**换会话必须换 id，继续旧会话必须沿用同一个 id**。
- 笔记本（`components/NotebookPanel.tsx`、`lib/notebook.ts`，侧栏底部「笔记本」，同样要 `learning` 为真）：选区操作条的「收藏」（聊天区、子会话、文件阅读器里都有）把选中的文字连同来源 POST 到 `/notebook`；摘录存在后端，来源只是 `{conversation_id, message_id, title}`。会话里的来源是会话 id + 回答消息 id（子会话记子会话自己的 id）；文件里的选区没有会话，来源 id 是 `file:<fileId>`、只显示不能跳。面板（右侧 `Drawer`）有防抖搜索（`?q=`）、Markdown 渲染的摘录、就地改备注、删除 / 清空（带确认）、「问问 AI」（新对话，摘录预填成引用块，不发送）、「考我这个」（新对话并自动发送 `quizPrompt`）。列表**分页**：打开时只取第一页（`PAGE_SIZE` 50 条），底部「加载更多」带着 `offset` 往下接（按 id 去重），取完了按钮消失；换搜索词从头取（不带 `offset`），新增 / 改备注 / 删除后回到第一页，列表和 `total` 一起换；接页失败只给一句提示、不动已经显示的列表，再点一次就重试；顶部写「共 N 条，已显示 M 条」。来源「本机有这个会话」用 `history.has(id)` 判断（只查元数据）：有就切过去（子会话开抽屉），`Session.scrollTo` → `ChatView.scrollToMessageId` → `MessageList` 滚到那条回答并加 `answer-flash` 高亮 1.6 秒（要跳转时 `ChatView` 不贴底）；没有就置灰，提示"这条来自另一台设备上的对话"。
- 历史会话存在**本机** IndexedDB，后端不存（每台设备各自一份）：`lib/history.ts`。分两个 store，`conversations` 只存标题、更新时间、`parentId` / `anchor` / `turns` / `contextCount` 和学科 / 考点分组字段 `subject` / `topic` / `classifiedAt`（见「会话分组」；列表不用读出图片），`contents` 存消息，**子会话只存分叉之后自己的消息**，`load` 时再接上父会话的前 `contextCount` 条（父会话只追加不改，前缀不会变；`save` 时父会话缺失或前缀 id 对不上就保留完整消息、`contextCount` 置 0，不丢数据）；DB 版本 2：v1 里子会话完整复制了主会话消息、锚点没有 `kind`，升级时按同一规则切掉前缀并补上 `kind`，迁移失败整个回滚；图片是压缩后的 JPEG data URI；**思考过程不写入存储**（`forStorage`，存的是去掉 `reasoning` 片段后的副本），所以历史会话重开时只有正文、工具和来源。**不做自动清理**：会话只在用户显式删除时消失，删就整条删（消息不能单独删，也没给消息留删除入口）。列表分批加载（`store.list({ offset, limit })`，侧栏每页 20 条，滚到底再取下一页）；一页没撑满侧栏时 `ConversationPanel` 自动补一页，否则没有滚动条就没法上拉。标题只在**第一次保存**时取第一条提问，之后保存不覆盖，重命名（`store.rename`）只改标题、不动消息和排序，所以改过名的会话继续提问标题不会变回去。侧栏补页读失败后不自动重试（只有用户再上拉或点"上拉查看更多"才重试）。生成结束后 `ChatView` 把消息交回 `App` 写入；删除会话时用 `deleted` 集合挡住卸载时的补写，否则删掉又会写回来。
- 会话搜索与置顶（`lib/search.ts`、`lib/history.ts`、`components/ConversationPanel.tsx`）：侧栏「新对话」下面是搜索框（250ms 防抖、`AbortController` 丢弃过期结果、`allowClear`）。先按标题匹配，再流式扫 `contents` 找正文，最多 50 条；正文命中取「围绕首处关键词 ±24 字」的片段并高亮（`snippetAround` / `splitHighlight`），大小写折叠时保证下标对齐原文；子会话的命中共算到父会话头上（标题和片段用父会话的），文件阅读器的子会话不参与；搜索时隐藏分组和分页、停掉「一页没撑满自动补页」，清空回到原列表。置顶是 `ConversationSummary.pinned?: number`（可选字段，**没升 DB 版本**）：`store.setPinned(id, at|null)` 写置顶时间，`list()` 先取全部置顶（后置顶的在前）再按 `updatedAt` 分页，所以置顶项不会跨页重复或丢失；侧栏最上面单独一个「置顶」组，置顶项不进学科 / 考点组；会话菜单第一项是「置顶 / 取消置顶」，重命名仍不动排序。
- 输入框草稿（`lib/drafts.ts`，localStorage 键 `asktolearn.drafts`，`{会话 id: {text, at}}`）：最多 50 条、30 天、单条 2 万字，500ms 防抖 + 卸载 / `visibilitychange` / `pagehide` 时 flush，坏数据和配额满都静默。`Composer` 的 `draftKey` 不传就没有草稿行为（快捷提问等不受影响），`ChatView` 传会话 id；只有用户自己打的字才写草稿（预填、读出来的草稿不反写），发送后清空，引用块和图片不入草稿。
- 图片编辑（`components/ImageEditor.tsx` + `lib/imageEdit.ts` + `styles/image-editor.css`）：输入框图片列表里每张一颗「编辑」按钮，打开全屏 `Modal`：左 / 右转 90°（裁剪框跟着转，框住的还是同一块内容）、四角 + 四边共 8 个手柄（44pt 命中、可视圆点 14px）、拖框、重置；纯几何在 `lib/imageEdit.ts` 并有单测。确认后走 canvas 裁切再 `prepareImage` 压缩并**替换原附件**；编辑期间计入 `preparing`，「压缩完才能发送」的约束不变。
- 自动朗读是偏好项（`lib/prefs.ts`，localStorage 键 `asktolearn.preferences`，默认关）：后端 TTS 可用时，**回答还在生成就边生成边读**。`ChatView` 盯着最后一条助手消息的文字长度，把新增部分喂给 `useSpeaker.push`，凑够一句就送合成；`status` 变 `ready` 时 `end()` 把剩下的一次读完。打开历史会话不重读旧回答（`restored` 集合），用户点停止/开始录音/发新消息后这条回答不再自动接着读（`skipped` 集合）。自动播放没有用户手势，所以 `ChatView.send()`（点发送、回车、点欢迎页建议词都走它）在同步流程里调用 `speaker.prime()` 解锁 `AudioContext`；只在开了自动朗读且后端有 TTS 时才调。`useSpeaker` 卸载时 `SentencePlayer.close()` 释放 `AudioContext`（每个会话一个播放器，浏览器限制同时存在的数量）。
- 回答操作栏（`components/AnswerActions.tsx`，样式 `styles/chat-extras.css`）：每条有正文的回答下面一排图标按钮——复制 Markdown 原文（图标变对勾 1.6 秒）、重新生成（只给最后一条、生成中不给）、朗读（按 `tts`）、收藏到笔记本（按 `learning`，成功后实心星 + `aria-pressed`，再点不重复提交），`extra` 位给「加入复习」（`ReviewButton`，由 `App` 通过 `ChatView` 的 `answerExtra` 传进来，**只在最后一条回答**上显示）。触屏不靠 Tooltip：图标变化就是反馈，命中区用伪元素外扩到 44pt。
- 一键追问（`lib/followUps.ts`）：最后一条已完成、没有卡片在等作答的回答下面三颗胶囊「再讲简单点 / 举个例子 / 考我一道题」，点了直接走 `ChatView.send`；`ChatView` 的 `showFollowUps` 默认关，只有主会话传 true，子会话和快捷提问不显示。
- 追问建议（`hooks/useSuggestions.ts` + `components/SuggestedQuestions.tsx`，样式 `styles/suggested.css`）：回答结束后在输入框上方浮出**一行**短气泡（一颗灯泡图标 + 最多三颗，`flex-wrap: nowrap`，放不下就横滑、不截断问句，触屏命中区 44pt），点一下直接发出去。结果按最后一条回答的 id 存，换回答就不显示旧的；同一条回答只请求一次；生成中、子会话、快捷提问都不发。偏好 `suggest`（默认开）关掉就完全不请求，设置里能改。
- 编辑提问：最后一条用户消息可就地变成文本框（引用和图片只读保留），确认后从这条起截断重发（`editQuestion` 同时同步 `messagesRef`，免得 `skipPending` 把旧消息写回来），Esc / 取消还原；生成中不给编辑。
- 错误与断网：出错时已经生成的部分正文保留，错误条给「重试」（= 重新生成上一条）和「关闭」；`lib/errors.ts` 的 `describeError(error, online)` 断网优先说没网，`hooks/useOnline.ts` 在输入框上方给一行「网络已断开」，恢复在线自动消失。
- 生成反馈与「停止并追问」：等首个 token 时「思考中… N 秒」每秒刷新（`lib/duration.ts` + `hooks/useElapsedSeconds`），思考块标题也带用时（历史会话没有计时就还是「思考过程」）；发送键仍是停止键，但生成中输入框有内容时回车 = 先 `stop()` 再发，提示写在 Composer 的 footer。
- 朗读的分句在 `lib/speechStream.ts`（`SpeechStream`）：句末标点 `。！？!?；;` 和换行切句，`.` 后面跟空白才算句末（`Dr.`、`e.g.` 之类的缩写除外）；不足 12 字并到下一句，超过 100 字在逗号/顿号/空格处切开；代码块整段跳过只留一句提示；`$...$`、`$$...$$` 收齐后才转写，没闭合的公式等下一块增量，所以不会把半截 TeX 念出来。
- 公式朗读靠 `lib/mathSpeech.ts` 的 `texToSpeech`：分式读作"b 分之 a"、偏导分式读作"f 对 x 的偏导"、上下标读"的平方/下标 0"、求和积分带上范围、希腊字母和比较符号换成中文；认不出的命令丢掉。TTS 模型没有读 LaTeX 的能力，改提示词也不如就地转写可靠。
- 后端能力（`/capabilities`）在连上后取一次，之后每次窗口重新获得焦点再取一次：在后端配置页改了开关，切回应用就能看到。健康检查（`checkHealth`）有 5 秒超时；换后端地址后，上一个地址的连接状态不沿用。
- 引用提问与子引用：在消息区选中文字后浮出操作条（`hooks/useSelectionQuote.ts` + `lib/selection.ts` + `components/SelectionToolbar.tsx`）：复制、朗读（走同一个播放器）、引用（填进输入框，作为这一条提问的引用块）、子引用（新开一个 BTW 子会话）。**触屏上的聊天区不用系统选区**：iOS 的「拷贝 / 查询 / 翻译」菜单没法改也没法单独关掉，会和操作条叠在一起，长按空白处还会顺手选中附近的字，所以 `App.css` 在 `pointer: coarse` 下把 `.chat-scroll` 及其子元素设成 `user-select: none` / `-webkit-touch-callout: none`，`useSelectionQuote(scrollRef, { touch: "handles" })` 自己接管：长按 450ms 选出手指下的**一个词**（`lib/touchQuote.ts` 用 `Intl.Segmenter` 分词，中文是「泰勒 / 公式」这样的词、不是整句；没有 Segmenter 时退回按字符），范围按 `Range.getClientRects()` 的每一行铺一层浅色底（`components/SelectionHandles.tsx` 用 portal 画在 body 上，z-index 60；不用 CSS Custom Highlight API，它在有些 WebView 里不上色），两端各一颗圆点（`components/SelectionHandles.tsx`，挂在 body 上、视口坐标），拖圆点按词边界加长 / 缩短，可以只选半句话；长按住不放继续滑也能加长。按在空白处（空白或标点）不选，手指移动超过 10px 当滚动、滚动时收起选区。文字仍走 `rangeToQuote`（公式换回 TeX、列表带 `- `）。桌面（鼠标 / 触控板）继续用原生选区，只听 `selectionchange` 和滚动。文件阅读器（`FileViewer`）保持 `native`，PDF / Word 的字只能原生选，松手时清掉选区让 iOS 菜单消失的兜底还在。摘录时把 KaTeX 的排版结果换回 TeX 原文（读 `annotation[encoding="application/x-tex"]`，行内 `$...$`、独立 `$$...$$`），段落之间空一行、列表写成 `- `、表格用制表符。引用以 `> ...` 引用块 + 空行 + 问题拼成一条提问（`lib/quote.ts`），用户消息气泡再把两者拆开显示。
- 子引用（BTW）：点子引用只是开一份草稿——把主会话**到这一刻为止**的全部消息当上下文（`contextCount` 记下条数），所以之后主会话怎么聊都不会进子会话；第一次在子会话里提问、生成结束保存时才真正建记录（`hooks/useHistory.ts` 的 `saveChild(id, messages, meta)`），没提问关掉就不留下空会话、主会话里也不会冒气泡。子会话有自己的 id，后端派生的 OpenCode 会话头也跟着不一样。子会话不出现在侧栏（`list()` 跳过有 `parentId` 或 `anchor` 的记录），删主会话时连直接挂着的子会话一起删（子会话不嵌套）。开草稿时的上下文取 `App` 里 `latest`（`persist` 最近一次收到的主会话消息），不是 `session.messages`（那只是打开时的初始消息）。抽屉里只渲染 `contextCount` 之后的消息（`ChatView` 的 `visible`），前面的上下文只发给模型不显示，引用原文预填在输入框里，提问后清掉。抽屉不显示欢迎语（`MessageList` 的 `showWelcome`），未提问时只留一句提示。新会话的欢迎页也不放建议问题。抽屉右上角"放大"把子会话铺满窗口（正文仍按主会话宽度居中），标题换成"返回主会话"，点它关掉子会话回到主会话；放大只改抽屉宽度，会话本身不重挂载，流式输出不会被打断。子会话的 `anchor` 是 `{ kind: "message", messageId, quote }`（画板开出来的 `messageId` 带 `board:` 前缀）或 `{ kind: "file", fileId, name }`。消息子会话在对应回答的**末尾**排成一行小气泡（`MessageList` 的 `ChildChips`），不再去匹配正文里的段落（`paragraphs.ts` 已删）。同一条消息上的子会话按 `createdAt`（第一次保存的时间）排，再问一句不会让气泡换位置；气泡文字是 `「引用前 12 个字…」 · N 轮`（`turns` 不含继承来的上下文；引用为空时写 `顺便一提`），同一条回答上有多个子会话时靠引用开头分辨。
- 输入框（`components/Composer.tsx`）图片还在压缩时不能发送（否则这张图会漏在这条消息外面）；申请麦克风权限期间再点录音不会再开一个录音，等授权时组件卸载的话录音立刻取消。输入框只用 `Sender` 的官方槽位，不自己画控件：引用放 `Sender.Header`；图片放另一个 `Sender.Header`，里面是 `Attachments`（`forceRender`，收起时文件选择框也要在）。`Attachments` 的 `beforeUpload` 里自己压缩图片并返回 `Upload.LIST_IGNORE`，列表状态由 `Composer` 持有（`items`、`onRemove`）；整批文件只在第一个文件那次回调里处理；左侧图片按钮靠 `Attachments` 的 ref `select()` 打开选择框。录音用 `allowSpeech` 的受控模式（`recording` 来自 `Composer` 的录音状态，点按钮时回调 `onRecordingChange`），发送按钮在自定义 `suffix` 里用 `components.SendButton` 的 `disabled` 控制（有文字、引用或图片才可点），所以不用再往输入框塞占位空格。`Sender.Header` 的标题栏自带关闭按钮，关闭引用或清空图片都走它的 `onOpenChange`。思考强度也放在 `Sender.Header` 里（左侧 `prefix` 的灯泡按钮负责打开，标题栏本身不可点），选项是默认 / 关闭 / 低 / 高 / 最高，只在 `/capabilities` 的 `thinking` 为真（`llm_provider=deepseek`）时出现；选中后写进偏好 `prefs.thinking`，发送时作为请求体的 `thinking` 带给后端，选"默认"就不带这个字段、用后端配置的值。
- 画板（`components/BoardPanel.tsx`）：顶栏的「画板」按钮在右边浮出一块 iPadOS 备忘录那样的手写板（宽 380，窗口宽度 ≥ 1100（`App.tsx` 的 `BOARD_DOCK_MIN_WIDTH`）时主区域带上 `board-docked` 类，由 CSS 让出 392 + `--safe-right` 的右内边距，免得盖住输入框，更窄就浮在对话上面），里面有写字 / 橡皮 / 框选、撤销、重做、清空（按钮在触屏上 44pt）。
  - 全屏 / 侧边：头部按钮切换（`FullscreenOutlined` / `FullscreenExitOutlined`），偏好 `prefs.boardMode`（默认 `side`，沿用上次）；窗口窄于 768（`SIDEBAR_MIN_WIDTH`）时侧边本来就铺满，按全屏布局显示并隐藏切换，不改写偏好。全屏是 `position: fixed`，按 `--vv-top` / `--vv-height` 和 `--safe-*` 摆放（软键盘、Pencil 工具栏弹出不露黑边），z-index 压过阅读器和顶栏，带 `role="dialog"` 和 `aria-modal`；只淡入，**不做宽高过渡**（过渡期间 ResizeObserver 逐帧触发，画布会逐帧重分配）。全屏期间对话区和侧栏保持挂载（流式回答、会话状态不丢）但加 `inert`，并用 `content-visibility: hidden` + `visibility: hidden` 不渲染（前者省排版和绘制，后者兜住还不支持它的 WebKit）。Esc 先退回侧边（窄窗口直接关），再按一次才关闭。顶部工具条：左边工具（三颗小按钮，不是 `Segmented`：iPad 上 `Segmented` 的分段点起来也一样要点两次）、中间撤销 / 重做 / 清空、右边「题目」「问 AI」「选项」「回到侧边」「关闭」。**「选项」不再用弹出层**：点一下在头下面展开那一行开关（和侧边同一份 `BoardOptions`，两个开关在左、「现在看看」紧跟右边，窄了才换行），再点收起——弹出层在 iPad 上第一次点也常常被吞。所有画板按钮（工具、撤销 / 重做 / 清空、题目 / 问 AI / 选项 / 全屏 / 关闭、画布里「上面 / 下面还有笔迹」、提示条和「就用这块」）都走 `hooks/usePress.ts` 的「按下就生效」，见下一条。进入全屏把焦点移进面板，关掉后焦点回到打开它的按钮。
  - 竖向滚动（`lib/boardView.ts`）：视口偏移 `scrollY` 以画板宽度为单位，是面板内部状态、不存盘、换会话归 0；渲染用 `BoardView.y`，`pointAt` 加回偏移，`clampPoint` 的 y 只受硬上限 `MAX_BOARD_Y`（40）约束。滚动范围 `[0, max(0, inkBottom − viewHeight / 3)]`：最后一笔最多滚到视口上三分之一处，下面永远留着可以接着写的空白，笔写到视口底边附近不自动滚。输入：滚轮 / 触控板（原生监听、`passive: false`，行 / 页 / 像素三种单位换算）、两指拖动（第二根手指落下时取消正在画的这一笔，不留半笔和撤销点）、用过 Apple Pencil 后单指拖动改为滚动（轻点忽略；没有用过笔时单指照常写字），笔在写时手掌落下不改手势。滚动用 rAF 合并成一帧一次重画，不做惯性；右边缘细滚动条只显示不拖（滚动时出现、静止 800ms 淡出），视口上下还有笔迹时边缘提示可点跳过去。切模式 / 改窗口大小时视口顶部对应的 y 不变，越界才夹回。
  - 全屏里问 AI：工具条「问 AI」展开贴底输入条（Enter 发送、Shift+Enter 换行；留空等同「看看我写得对不对」），把整块画板（宽 840）作为**主会话**的一条新提问发出，然后自动退回侧边（窄窗口没有侧边，直接收起画板）；主会话正在回答或画板为空时禁用并说明。走 `App.prefill` 的 `send: true` → `ChatView` 的发送流程（`prepareImage`、`prime()`、`skipPending`，并记下画板指纹免得自动附带重复发），`Composer` 不会再预填一次。旁观提示条和框选的「就用这块」在全屏里照常显示。
  - 题目参照：全屏时「题目」展开一条只读的题干，默认折叠。取最近一次 `ask_question`，没有就用最近一条提问（引用块去掉，有图给缩略图），逻辑在 `lib/boardReference.ts`，`components/BoardReference.tsx` 用 `Markdown` 渲染；最高占画布 30%，超出内部滚动。
  - 坐标：笔迹的 x、y 都以画板**宽度**为单位（x 在 0~1，y 从顶边往下数，只受 `MAX_BOARD_Y` 约束），存在单独的 IndexedDB `asktolearn-board`（一个会话一块画板，`lib/boardStore.ts`）。面板宽高比怎么变（窗口缩放、侧边 / 全屏、iPad 旋转），笔迹都只是等比缩放、不变形，视口高度跟着变。线宽按 `BOARD_REFERENCE_WIDTH` 换算，和笔迹一起等比。
  - 存储格式带版本：记录的 `version: 2`，点是 `{x, y, p}`（`p` 是压力）。没有 `version` 的是旧格式（x、y 各自按画布宽、高归一化，没存画布高度），`load` 时由 `migrateStrokes` 迁移：y 按 `LEGACY_HEIGHT_RATIO`（1.8，旧面板停靠时的高宽比）乘进去，压力补 `FIXED_PRESSURE`；下次保存才写成新格式。
  - 撤销 / 重做：`lib/board.ts` 的 `BoardHistory` 是笔迹快照栈（上限 100 步，笔迹不可变，快照共享每一笔），`hooks/useBoardHistory.ts` 持有它并绑定 Ctrl/Cmd+Z、Ctrl/Cmd+Shift+Z（Ctrl+Y）；焦点在输入框里不抢。笔迹本身仍由 `App` 持有，每次变化经 `onStrokes` 交出去，外面换了一份不是从这里交出去的笔迹（切会话、读完存储）栈就重来；栈不存盘，刷新后笔迹在、撤销栈没有。橡皮一次拖动擦掉的多笔合成一步（`pushHistory` 的 `amend`）。清空也是一步，所以**清空不再弹确认、也不再删用这块画板开的子会话**（它们留在底部列表里，各自带着当时的图）。
  - 性能：画布倍率 = min(devicePixelRatio, 2)，再按总像素约 800 万封顶；`getContext("2d", { desynchronized: true })` 做特性检测（Chromium 走低延迟合成，Safari 忽略）。全量重画按笔画包围盒（`strokeBounds` 的 WeakMap 缓存）剔除视口外的笔，滚动 / 尺寸变化 / 撤销 / 取消半笔用 rAF 合并成一帧一次；边写边画仍走增量路径。橡皮先用加容差的包围盒排除再逐点算。`boardSignature` 在 `App` 和 `BoardPanel` 里按 `strokes` 引用 `useMemo`。`BoardPanel` 是 `memo` 的，传给它的回调都用 `hooks/useStableCallback` 保持引用不变，流式回答时不跟着重渲染。笔迹保存是尾随防抖 600ms（`lib/boardSave.ts`），页面隐藏 / `pagehide` / 关闭画板 / 切会话 / 卸载时 flush，切会话不会把旧会话的笔迹写进新会话。
  - 压感：只有 `pointerType === "pen"` 的 `pressure` 可信（手指和鼠标按下时报的是固定 0.5 或 0，不代表力度），其余固定存 `FIXED_PRESSURE`（0.5）；线宽 = 基准 × (0.4 + 1.2 × 压力)，所以固定压力正好是基准线宽。触控笔的压力对新读数只靠近一半（`PRESSURE_SMOOTHING`），否则线会一粗一细。绘制按相邻点中点连成二次曲线、每段取控制点的压力定线宽（`drawStroke`），屏幕和导出走同一个函数。
  - 增量绘制：正在画的一笔只放在 ref 里（一笔的 down/move/up 可能在同一个事件循环里处理完，读 state 会拿到旧值），每个点直接接着画到画布上（`drawStroke` 返回已定型的段数，下次从那里继续；最后一段会随新点变形，每次重画）；只有抬笔、撤销、擦除、画布尺寸变了才全量重画。框选框是画布上方的一个 DOM 元素，不占重画。画布纸张固定浅色（深色主题也一样），因为导出给模型的图要白纸黑字。用过触控笔（`pointerType === "pen"`）之后，手指的指针不再落笔（防手掌误触，同备忘录的"只用 Apple Pencil 绘画"）；笔迹用 `getCoalescedEvents()` 捡回被合并的点，Pencil 的线才不会有棱角。
  - 指针手势：规则全在 `lib/boardGesture.ts` 的纯 reducer（`reduceBoardGesture(状态, 事件, {tool, strokes, scroll, width, point})` → `{state, actions}`）：手势状态只有「按下的指针 + 是否用过笔 + 当前阶段（idle / draw / erase / select / pan / tap）+ 这一次按下的时间戳 `pressAt`」，动作是 `startStroke` / `appendStroke` / `commitStroke` / `cancelStroke` / `erase(amend)` / `selection` / `scrollTo` / `settleView`。点距过滤、压力平滑、框选阈值、单指拖动的阈值、橡皮的「一次拖动合成一步」都在这里，`BoardPanel` 只读 DOM（坐标、画布宽度、合并采样点、`event.timeStamp`）并把动作落到画布、撤销栈和视口上；状态放在一个 ref 里（不进 React 状态，画到一半不重渲染）。测试在 `boardGesture.test.ts`（每条规则一个用例）和 `BoardPanel.test.tsx`（指针事件到 `onStrokes` 的回归）。
  - 笔尖短暂离屏（iPad 上写「十」字，横写完抬笔马上写竖，竖没反应）：iPadOS 上笔尖很快离屏又落下时，`pointerup` 可能根本没来、也可能晚于新的 `pointerdown`，指针 id 还常被复用。reducer 因此两条规则：**落笔时上一笔还没结束（阶段是 draw / erase / select，同一个指针 id 或来的是笔）先把它收下来**（`commitStroke`），不然它会丢在半空；**抬笔 / 取消 / `lostpointercapture` 带的时间戳早于这一次落笔（`pressAt`）就当是上一次按下的尾巴，直接丢掉**，不能结束刚起的一笔。另外笔落下可以打断手掌压出来的滚动（`pan`），不用等手掌抬起。没有 `timeStamp` 的环境退回原来的顺序判断。
  - **笔尖快速离屏换笔画没反应的真正根因（2026-12，WebKit bug 217430，没法在 Windows 复现）**：上面这两条规则只管「事件到了页面之后」的顺序，用户在真机上仍复现，因为那一下 `pointerdown` 根本没到页面——iPadOS 的 Safari / WKWebView 把笔尖离屏后很快再落下的那一下交给了系统手势（Scribble、双击缩放），页面里既没有 pointer 事件也没有 touch 事件；`touch-action: none`、`user-select`、pointer 事件上的 `preventDefault`、改捕获方式都挡不住（Apple 开发者论坛 thread 662874、mikepk.com 2020-10 的最小复现、davidzenisu/game-drawing-duel PR 372 在 iPad 上实测同一现象）。可靠的挡法是在画布上给笔的 `touchstart` / `touchmove`（`changedTouches[i].touchType === "stylus"`）做 `preventDefault`，监听必须 `passive: false`，pointer 事件照常派发、手指触摸不动。实现是 `hooks/useStylusGuard.ts`，画板（`BoardPanel`）和考场草稿画板（`ExamBoard`）都挂；画布另加 `user-select: none` 和 `-webkit-touch-callout: none`。reducer 的规则保留作防御（`BoardPanel.test.tsx` 里「快速换笔画的真机事件顺序」一组覆盖：up 与 down 同一次提交、更新夹在中间、缺 up（同 / 不同指针 id）、up 和 lostpointercapture 晚到、悬停 move、cancel、连写「十」「干」「田」，这些顺序在旧代码上本来就通过，所以它们是回归防线，不是根因证据）。这一条只能在 iPad 真机验证；如果仍复现，在设置 → Apple Pencil 里关掉 Scribble 能确认是不是它。
  - 按钮「按下就生效」（`hooks/usePress.ts`）：iPad 上画板顶部按钮常要点两次，第一下只把焦点给按钮、`click` 不派发。所以这些按钮在 `pointerup` 里直接执行（手指在按钮外面松开不算），随后的那次 `click`（`detail` 大于 0）丢掉；键盘 Enter / Space、辅助技术和程序里的 `click()`（`detail` 为 0，或压根没有 pointerup 的退路）照旧由 `onClick` 执行，任何路径都只执行一次。`pointerdown` 只在非鼠标时 `preventDefault`，按钮不抢焦点、软键盘不会因此收起来。`hooks/usePress.test.tsx` 覆盖这些路径。
- 画板附带与旁观（都默认关，开关在画板面板里，存偏好 `attachBoard` / `watchBoard`）：
  - 随消息自动附带：`lib/board.ts` 的 `boardSignature`（笔数、总点数、最后一点）是笔迹指纹；`ChatView` 在 ref 里记最近一次附带（含手动点「画板」）的指纹，发送时指纹变了才由 `Composer.onAutoBoard` 导出并压缩后附上，没变就不重复；子会话没有 `onQuoteBoard`，不附。
  - 画板旁观：`/capabilities.board_glance` 为真才显示开关。`hooks/useBoardWatcher.ts` 在笔迹变了并安静 15 秒、距上次调用 ≥ 60 秒、窗口可见、主会话没在回答时，把画板（宽 1024，640 手写分数看不清）连同最近一条提问前 300 字和**最近四条消息的文字**（`App.glanceContext`，「学生：… / AI：…」，最多 2000 字）发 `POST /board/glance`；安静时间和最小间隔是偏好 `glanceQuietSeconds` / `glanceMinGapSeconds`（默认 15 / 60 秒，范围 5–120 / 30–600，设置页「画板」分组里改）。同一指纹只看一次，429 和网络错误静默吞掉；自动看了一眼但没发现问题时，底部给一句「AI 看了一眼，没发现明显问题」，5 秒后消失，免得让人以为没反应；「现在看看」按钮（侧边选项行和全屏工具条）调用 hook 的 `glanceNow()` 立即看一次，不受安静时间限制，失败给一句提示，之后仍按最小间隔排自动查看。只在画板面板打开时运行（hook 住在 `BoardPanel` 里）。返回 `note` 时底部出提示条，「问问 AI」把画板图和提示预填进主会话输入框（`App` 的 `prefill` → `Composer.prefill`，不自动发送；全屏时先退回侧边），60 秒后自动淡出。
## 会话分组（学科 / 考点）

- 侧栏（`ConversationPanel`）把**主会话**按「学科 → 考点」折叠分组，免得列表杂乱。分类字段只存在本机 IndexedDB 的会话元数据里（`lib/history.ts`）：`ConversationSummary.subject`（`politics` / `math2` / `english2` / `cs408`）、`topic`（考点名，可能为空串）、`classifiedAt`（什么时候试过分组）。老记录没有这三项，按未分类处理；子会话（`parentId` / `anchor`）不进侧栏，也不分类。
- 分类由后端 `POST /classify` 做（同一访问令牌）：请求 `{text: 第一条问题（1–2000 字）, title?: 标题}`，响应 `{subject, topic, confidence, source}`；学科可能是 `other`，表示分不出来。前端在 `lib/classify.ts`：`other` 和未知学科都归成"没有分类"，结构不合法、404 / 501 / 5xx、断网、10 秒超时（`CLASSIFY_TIMEOUT_MS`）一律返回 `null`——不抛错、不弹提示、不挡聊天和保存。`hooks/useHistory` 只在 `App` 传了 `classify` 时才启用分组（`App` 传 `classifyConversation`），不传等于整个功能关掉。
- 触发点：**新会话第一次有助手回答的保存之后**在后台问一次（`useHistory.save` 里的静默 `void`）。写回走 `store.setGroup(id, {subject, topic})`，只动元数据、不动消息 / 标题 / 排序；每会话只自动试一次——已经有 `subject`、或已经有 `classifiedAt`（判成 `other` 也算试过）就不再问，用户换话题也不会在分组之间来回跳。之后的重复 `save` 会保留已有分类。
- 补分类：侧栏里已经加载出来、还没有 `classifiedAt` 的会话，在打开时低优先级补一次——一次只跑一个、两条之间停 800ms（`BACKFILL_DELAY_MS`）、按最近更新排、窗口不可见时不发。失败（超时、旧后端 404）后本次打开退避 5 分钟（`CLASSIFY_BACKOFF_MS`，只在内存里），**下次打开还会重试**，不永久拉黑。成功时用 `setItems` 只改那一条，不重排整列，正在看的会话不会因为分类到达而滚走。
- 旧后端没有 `/classify`（404）：所有会话都留在未分类，侧栏就是原来的「最近」平铺列表，行为不变。
- 侧栏分组规则在 `lib/conversationGroups.ts` 的纯函数 `groupConversations`：学科按组内最近更新时间排、标题是学科名 + 该组会话数；学科展开后按考点分组，考点也按最近更新时间排，标题写「考点 · N」（后端没给考点时写「其他考点」）；组内会话按最近更新排。没有分类的会话排在最后的「未分类」组；**一条分类都没有时**不显示分组头，退回原来的「最近」标题（旧记录、旧后端都是这样）。库里被改坏的学科名按未分类处理，不会冒出空标题的组。
- 折叠交互：分组头是 `<button>`（`aria-expanded`、键盘可达、触屏 44pt；箭头随展开旋转），不抢会话的点击 / 菜单 / 选中。**默认全展开**（考点组通常只有几行，收起反而要多点一次）；折叠状态只记"收起了哪些组"，键是 `subject:<学科>` / `topic:<学科>:<考点>`，存在 localStorage `asktolearn.groups.collapsed`。当前会话所在的学科和考点会被自动展开一次（切会话、分类刚到达时），用户手动收起后不再强行掰开。分页不变：分组只对已加载的会话做，「上拉查看更多」后新会话自动并进对应组。

## 作答过程观察（阶段五）

- 目的：交卷后不只给分，还能看到「哪题停留久、什么时候才开始写、改了什么、草稿怎么用、失分集中在哪里」，并把这些结论记进长期记忆，之后的讲解和学习分析可以接着用。用户明确说过不需要考虑「越界监控」的顾虑；只采集作答过程，不采集输入框以外的东西。
- 行为数据 `observations.ExamBehavior`（`bank/observations.py`）：`view_ms`（前台停留）、`first_input_ms`（第一次动笔距第一次看到题）、`input_ms`（第一次到最后一次动笔）、`edits`（选项 + 文字 + 图片的改动次数）、`choice_changes[{at_ms, choice}]`（每次改成了什么）、`text_changes[{at_ms, length, text?}]`（按保存节奏留最近 40 次，`text` 截到 300 字；不逐键存）、`focus_away`（切题 / 切后台）、`board_used` / `board_strokes` / `board_ms`。全部有 `ge` / `le` 限制，`extra="forbid"`；列表按最近 100 / 200 条裁剪，防止前端卡住或重复上报把一条记录撑大。前端的 `lib/examBehavior.ts` 是纯记录器，切换题目 / `visibilitychange` 时进出，测试覆盖停留、首次作答、改答轨迹、切后台和画板。
- 考试成绩页的「分析我的作答」走 `POST /bank/exams/{id}/observation`：`observations.build_prompt` 把卷面、每题行为、作答和得分拼成纯文本（不含答案原文以外的敏感内容），`observations.generate` 用 `services.tutor_agent.model` 单轮、无工具、无记忆、`quick_model_settings` 最低思考档、30 秒超时；失败抛 `ObservationUnavailable` → 503。草稿画板截图只在 `llm_vision` 打开时以 `BinaryContent` 交给模型，读不到或格式不对就当没有。
- 生成结果同时存 `exams.observation`（`{text, generated_at}`），并在记忆开着时 `memory.add_note(..., kind="habit")`（正文最多 480 字）；写记忆失败只记 warning，不影响返回。记忆每轮注入，所以之后的对话会自然带上「这个学生模拟考时…」的印象。
- 前端：考场每道题一页，切题 / 切后台会累计停留，选择题和文字改动随 `PUT answers` 的 `observation` 一起上报（800ms 防抖），交卷前再对每道看过的题 `PUT observe`（尽力而为，失败不挡交卷）。草稿画板是考场里的全屏轻量画布（`components/exam/ExamBoard.tsx`，白纸、撤销、清空，`prepareImage` 压成 JPEG），收起时把截图和笔数 / 时长记到当时那道题；交卷时把最后一版截图随 `submit` 的 `board_image` 交上去。成绩页在批改完成后自动生成观察，失败或想重写时用「分析我的作答 / 重新分析」。

- 画板怎么给模型看：输入框左侧的「画板」按钮把**整块画板**导出成 PNG（白底，每个画板宽度 840 像素，只导笔迹所在的范围加一圈白边，不带面板上下的空白；画板是空的就不导出，输入框提示"画板里还没有内容"），走 `prepareImage` 压成 JPEG 塞进图片列表，随这条提问一起发——没有别的读取通道，模型看到的就是这张图。框选一块后点「就用这块」：`lib/board.ts` 的 `boardImage` 按选区裁剪导出，然后开一个子会话草稿（`anchor.messageId` 用 `board:<主会话 id>`），图片预填在子会话输入框里（`ChatView` 的 `initialFiles` → `Composer` 的 `initialFiles`）。这种子会话在主会话正文里没有对应消息，所以不显示气泡，而是列在画板底部（`顺便一提 · N`）；删主会话或清空历史时会删掉对应画板。
- 文件阅读器（`components/FileViewer.tsx`）：顶栏「文件」调起隐藏的 `<input type=file>`，桌面端和 iPad 上都会弹系统文件选择框，不用额外插件。PDF 用 `pdfjs-dist`（`lib/pdf.ts` 按需加载 + Vite `?url` 的 worker），渲染在 `components/PdfPages.tsx`：先量出每一页尺寸、用占位撑起完整的滚动高度，再用 IntersectionObserver 只给可见区域上下各一屏内的页画 canvas 和透明文字层（`TextLayer`，容器要自己带 `textLayer` 类名，`App.css` 里补了它的样式，`--total-scale-factor` 由渲染时写在元素上，选中文字才拿得到原文），滚远了取消渲染任务并把 canvas 宽高置 0 释放（只移出 DOM 不会还内存，iOS 上尤其要紧），没有页数上限；单个 canvas 像素封顶 800 万、倍率不超过 2（`lib/pdf.ts` 的 `canvasRatio`），宽度变化经 150 毫秒防抖。中文 PDF 靠 CMap（没嵌入字体的 STSong-Light 之类）和标准字体：`pdfjsData.ts`（vite 插件，放在 `vite.config.ts` 旁边）把 `pdfjs-dist` 的 `cmaps/`、`standard_fonts/` 原样放到 `/pdfjs/` 下（dev 读 node_modules，build 输出为静态文件），`pdfDataUrls()` 给 `getDocument` 传绝对地址，用到才取、不进主 bundle、离线可用；用 `?url` 不行，pdf.js 要的是带真实文件名的目录。Word 用 `mammoth` 转只读 HTML（只支持 `.docx`，`.doc` 提示另存，`.rtf` 当不支持的类型）；mammoth 不过滤超链接地址，`stripUnsafeLinks` 只留 http(s) / mailto / 页内链接；图片用 object URL（在 effect 里建、清理时 `revokeObjectURL`；放在渲染里建的话，StrictMode 下第一次清理就把它 revoke 了）。框选在 `CropOverlay` 里拉框：图片按原图分辨率从 img 裁（`cropImage`）；PDF 页不裁显示用的 canvas（分辨率低，滚出可见区的页也已释放），而是对框重新 `page.render`（`cropPdfPage`，平移到框的左上角、放大约 3 倍、长边封顶 1200 像素）。选中的文字或框出来的图开的子会话是**独立会话**（没有 `parentId`、`contextCount` 为 0，不进侧栏），`anchor` 为 `{ kind: "file", fileId, name }`；`fileId`（`lib/fileId.ts`）是文件大小 + 头尾各 64 KB 的 SHA-256 前 16 位，不含文件名，所以改名、重开同一个文件都找得回来（`history.byFile`，`App` 打开文件时读出来传给阅读器的 `sessions`，标题栏显示「顺便一提 · N」）。提问后阅读器**保持挂载**，子会话抽屉盖在它上面，关掉抽屉回到原来的滚动位置和已解析的 PDF；阅读器里的操作条（和聊天区共用 `components/SelectionToolbar.tsx`，按传入的回调决定显示哪些按钮）要压过浮层（`.file-reader .selection-toolbar` 的 z-index）。`FileViewer` 的 `key` 是打开次数（`App.tsx` 的 `reader.key`），不是文件名 + 大小：同名同大小的两份文件也要当成两份，否则会沿用上一份的 PDF / HTML / 图片状态。错误提示（图片打不开、裁不出来）统一显示在 `reader-column` 末尾。
- iOS / iPad 适配（主要使用场景是 iPad）：
  - 视口：`index.html` 的 viewport 带 `viewport-fit=cover` 且禁止缩放；`body` 是 `position: fixed`，页面本身不滚。`hooks/useViewportFit.ts` 按 `lib/viewport.ts` 的 `viewportMetrics` 分三种情况：两个视口一样高时铺满整屏；**软键盘**（占掉 120 像素以上）时 `--vv-top` 写 **0**，`--vv-height` 写成「可见高度 + 系统的平移量」（下沿落在键盘上沿），外壳 `.shell`、弹窗、抽屉从屏幕顶部一直铺到键盘上沿，`<html data-keyboard="open">` 让 `--safe-bottom` 归零。**不要跟着 `offsetTop` 往下挪**：iOS 26 上 `position: fixed` 会跟着可见区的平移一起走，再挪一次等于把整块界面推到屏幕下方、中间留一片空白（用户在 iPad 上遇到过）；多出来的那一截在键盘上方、屏幕外，看不见。量到键盘打开时顺手 `window.scrollTo(0, 0)`，挡住 iOS 26 有时把布局视口本身滚走一截的毛病；**系统输入辅助条**（iPadOS 的手写 / Scribble 工具栏、硬件键盘的候选条，只占底部几十像素）不缩外壳——缩了会在工具栏下面留一条空白，这就是以前「界面被顶上去、底部一片空」的原因——改成 `--vv-top` 为 0、`--vv-height` 用布局视口高度，把这截高度写进 `--safe-bottom`，只让底部控件（输入区、画板提问条、侧栏）往上让开它，工具栏浮在内容上。各处用 `--safe-top` 等变量（`env(safe-area-inset-*)`）躲开刘海和 Home 条。这些没有在真机上验证过，改动后要在 iPad 上看。
  - 布局：窗口 ≥ 768 常驻侧栏，更窄用抽屉（`useWindowWidth`，iPad 竖屏、台前调度的小窗口都按窗口宽度算，不看屏幕）；输入框用网格排成"文字一整行、工具和发送在下一行"，窗口再窄文字区也不会缩成一条缝。输入区（`.chat-input`）和顶栏是浮在消息上面的毛玻璃，消息区底部和顶部用 `--input-h` / `--topbar-h` 留白；贴底判断要把输入区高度算进去。毛玻璃只给控件层（顶栏、输入框、选中操作条），内容层（回答、画板、阅读器）保持实色；`prefers-reduced-transparency` 时退回实色。
  - 选中文字：触屏上 iOS 自己会在选区旁弹"拷贝 / 查询"菜单且无法关闭，再跟着选区浮一条会叠在一起，所以触屏（`pointer: coarse`，`lib/platform.ts` 的 `isTouchDevice`）上操作条改停在输入框上方（`.selection-toolbar.docked`）。
  - 触控：`pointer: coarse` 时 antd 控件高度 44 / 36，图标按钮不小于 40；没有悬停的设备隐藏 Tooltip；界面控件不可选中、不弹 iOS 的长按菜单。画板整块（画布、提示文字、开关标签）也不可选中，工具条禁用触控手势：触控笔写字时手掌压上来不会开始选择 / 缩放手势，笔迹不会被打断；触控笔长按也会被面板上的 `selectstart` / `contextmenu` 拦下（输入框除外）；画板里的输入框单独保留选字。正文选区在触屏上 `touchend` 时先记下文字、再清掉原生选区，iOS 自带的「拷贝 / 查询 / 翻译 / 朗读」横条跟着消失，应用自己的操作条用记下的文字继续（拖动选择的过程中不清，否则手柄会消失）；清掉选区引发的 `selectionchange` 有 400 毫秒保护期，不会把操作条收掉。
  - 辅助功能（参考 swift-ios-skills 的 ios-accessibility）：动态字体——iOS 上用 `font: -apple-system-body` 量出系统字号换算成 `--type-scale`（`lib/dynamicType.ts`，限 0.85~1.6），消息字号和 antd 的 `fontSize` 跟着放大，回到应用时重新量；`prefers-reduced-motion` 关掉浮层滑入和面板过渡，`prefers-contrast: more` 加深分隔线和次要文字，`prefers-reduced-transparency` 让毛玻璃退回实色；外接键盘按 Esc 收起画板 / 阅读器，关掉后焦点回到打开它的按钮；浮层带 `role="dialog"`，发送、语音、停止这几个纯图标按钮有 `aria-label`。**不要在运行时切换 antd 的 `motion` token**：它一变整棵组件树会重新挂载，对话和画板里的状态全丢（`App.tsx` 的 `REDUCE_MOTION` 只在启动时读一次）。
  - 配色和字体取 iOS 系统色（#007aff / #0a84ff，分组背景 #f2f2f7 / 纯黑，次级背景 #1c1c1e）和 SF / 苹方；提问气泡是蓝底白字的"信息"风格。
  - iPad 打包：`.github/workflows/ios-ipa.yml`（手动触发，或推 `v*` 标签）在 macOS runner 上 `tauri ios init --ci`，用 perl 往生成的 `project.pbxproj` 里塞 `CODE_SIGNING_ALLOWED = NO` 再 `tauri ios build`，把 `.app` 打成**未签名** IPA（`.app` 只认 `*.xcarchive/Products/Applications/` 下恰好一个；`tauri ios build` 退出码非 0 但 xcarchive 已生成时只告警继续，否则失败；失败时上传 `build.log`；同一 ref 新触发取消旧的、tag 发布不取消；`contents: write` 只给 tag 触发的 `release` job）；装机要自己用 AltStore / Sideloadly 之类签名。`src-tauri/Info.ios.plist` 写了麦克风、相机、相册用途说明并允许 HTTP。runner 固定 `macos-26`（iOS 26 SDK，`macos-latest` 自 2026-06 起也指向它，固定是为了以后不被换成 iOS 27 SDK）。iPadOS 26 窗口化：plist 里不能有 `UIRequiresFullScreen`，iPad 要支持四个方向（Tauri 模板已满足）；tao 0.36 起在场景代理里固定返回 `minimal` 窗口控制样式（窗口控件算进顶部安全区、没有系统标题栏）。现在 Rust 壳在 `Builder::build()` 之后、`app.run()` 之前用 `objc2` 的 `class_replaceMethod` 把 `TaoSceneDelegate` 的 `preferredWindowingControlStyleForScene:` 换成返回 `unified`（`src-tauri/src/lib.rs` 的 `ios_window_controls`，只 iOS 编译；类名或方法不在了就跳过）。unified 下系统窗口按钮**浮在窗口左上角、不计入安全区**，所以前端 `hooks/useWindowControls` 判断「iOS 26+、iPad、窗口比屏幕小」时给 `<html>` 加 `data-window-controls`，`App.css` 的 `--window-controls-top`（44px）经由 `--vv-top-safe` / `--vv-height-safe` 把外壳和所有整屏浮层往下让一条，全屏后自动收回。**新做整屏浮层时摆放要读 `--vv-top-safe` / `--vv-height-safe`，不要直接读 `--vv-top` / `--vv-height`**。只在 Windows 上验过编译和前端测试，窗口按钮的实际样子、双击标题栏是否进全屏要 iPad 真机看。
- 助手消息按**模型输出的顺序**分块显示，不把思考、来源、工具都堆到消息末尾：`lib/messages.ts` 的 `answerBlocks` 把 `parts` 折成 `reasoning` / `tools` / `sources` / `text` 几块，`MessageList` 按顺序渲染。连着调用的工具合成一条 `ThoughtChain`（标题是工具的中文名，描述是搜索词或网址，点标题展开输入和结果）；连着返回的来源合成一块 `Sources`（默认折叠，点标题展开），每项前面是站点自己的 favicon（`faviconOf`：`<origin>/favicon.ico`，加载失败退回通用链接图标），同一个网址只留一条。思维链和来源之间要是又出现了思考，就会是"思考 → 来源 → 思考"两段，这正是模型真实的执行过程，别合并。关掉思考显示时只过滤 `reasoning` 块，工具和来源照旧。
- 沙箱可视化（`components/VisualFrame.tsx` + `lib/visualDoc.ts`）：把模型 `show_visual` 给的 HTML（可含 SVG / CSS / 内联 JS）放进 `<iframe sandbox="allow-scripts" srcdoc>`，接口是 `{ title, html, height }`（高度夹在 200~600；空内容或超过 20KB（按字节）显示"图形内容无效"、不建 iframe）。`MessageList` 的 `card` 块按 `show_visual` 的工具入参渲染它（`lib/clientTools.ts` 的 `parseVisual`，入参还在流式时先显示"正在画图…"）。
  - 安全模型：sandbox 只有 `allow-scripts`，**不加** `allow-same-origin` / `allow-popups` / `allow-forms` / `allow-top-navigation`（iframe 是不透明 origin，读不到父页的 DOM 和存储）；srcdoc 最前面是 CSP meta：`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:`，外加 `base-uri 'none'`（meta 里的 CSP 管不到 `<base>`，default-src 也不覆盖它），断网。我们的 `<head>` 开着不闭合，模型的内容原样接在后面：它自带的 doctype / html / head 标签会被并入或忽略，它再放 CSP 的 meta 只会和我们的取交集，放不宽。不要把模型的 HTML 用 `dangerouslySetInnerHTML` 放进父页。已在 Chromium 里实测：`fetch` 被 CSP 拦、`parent.document` 抛 `SecurityError`、`localStorage` 抛 `SecurityError`。
  - 主题：`DarkModeContext` 决定亮 / 暗。srcdoc 只在 iframe 挂载时按当时的主题拼一次（`--bg` `--fg` `--muted` `--accent` `--border` 和 `color-scheme`，值取 `App.css` 的 iOS 系统色，改了 App.css 的配色要同步 `visualDoc.ts` 的 `THEMES`）；之后切主题**只用 postMessage 把新变量发进去**，不重建 srcdoc，所以图形里拖到一半的滑块、播到一半的动画不丢。iframe 元素自己带 `color-scheme`，Chromium 里模型写的 `@media (prefers-color-scheme: dark)` 也跟着它走（已实测，不是跟系统）。Safari 没在真机验证。`key` 是 html：内容变才重建。
  - 健康检查：iframe 里的脚本（在模型脚本之前运行）在 `load` 时 `parent.postMessage` 发 ready，`window.onerror` / `unhandledrejection` 发 error；父页只接受 `event.source === iframe.contentWindow` 的消息，**不看 origin**——沙箱页的 origin 是字符串 "null"，所有沙箱页都一样，没法区分。3 秒内没收到 ready 或收到 error，就卸掉 iframe（免得死循环的脚本一直占着）、显示"图形没能加载"和"重试"，正文不受影响；重试换一个新 iframe。模型的脚本抛运行时错误（比如事件处理函数里）也会进这个状态。
  - 窗口高度固定（`height`，默认 320），宽度随气泡变化，iPad 上很宽：svg 写 `width:100%` 时高度跟着宽度走，整张图会被撑出窗口、下半截看不见（提示词里的范例以前就是这样写的）。所以 srcdoc 里的脚本在 `load`、300 毫秒后和窗口变化时检查内容是否比窗口高（`scrollHeight` 对 `clientHeight`，不用 `innerHeight`：横向滚动条会占掉一截），超出就给最大的那张 svg 加 `max-height` 压回窗口（viewBox 等比缩放、居中）；基础样式里 `input[type=range]` 清掉左右 margin（`width:100%` 的滑块加默认 2px margin 会让页面横向溢出、出滚动条）。提示词（`VISUAL`）也要求 svg 写 viewBox 并限制 `max-height`。已在 Chromium 里对 820 和 1180 宽的窗口验证整张图可见、没有滚动条；iPad 真机没验证。
  - 放大：antd `Modal`（宽 96vw、图形区高 80vh，Esc 可关），里面是同一份内容的另一个沙箱（`destroyOnHidden`，关掉就销毁）；关掉后在 `afterClose` 里手动把焦点还给"放大"按钮（Safari 点按钮不一定让按钮获得焦点，antd 自己的还原会落空）。
  - 缩放与平移（`lib/visualZoom.ts` + `VisualFrame.tsx` 的 `VisualViewer`）：卡片和放大弹窗内部都能放大到 1–4 倍、拖动看别处。只改外层 `.visual-content` 的 `transform: translate3d(...) scale(...)`，**iframe 的宽度、高度和 srcdoc 都不动**，内容不重排、不重新加载，图形里拖到一半的滑块和播到一半的动画都在。纯状态在 `visualZoom.ts`：`clampScale` / `panLimit` / `clampPan` / `zoomAt`（以焦点缩放，默认焦点是容器中心）/ `zoomBy` / `applyPinch`（两指，先按距离比缩放再按中点位移平移，焦点取**上一次**的中点，内容才跟手）/ `panBy` / `toggleZoomAt` / `resetZoom` / `zoomTransform`；`visualZoom.test.ts` 逐条覆盖，`VisualFrame.test.tsx` 覆盖模式切换、按钮、拖动、捏合、尺寸变化和内容变化。
  - **iframe 里的指针事件不会冒泡到父页**，所以是两级模式：**交互模式**（卡片默认）iframe 照常收点击、拖动、输入，工具栏的 − / + / 重置仍可用（按钮在 iframe 外面）；**缩放模式**（放大弹窗默认，那里是看图）在 iframe 上盖一层透明手势层（`touch-action: none`），同时给 iframe 加 `pointer-events: none`，单指拖动平移、双指捏合、触控板捏合（ctrl / meta + wheel，普通滚轮不拦、页面照常滚）、双击放大 / 复位。工具栏最左边是「缩放 / 交互」开关（`aria-pressed`，文字按钮，触屏上 44pt），退出后 iframe 恢复收事件；`−` / `+` / `重置` 以容器中心为焦点，图标按钮带 `aria-label`（`缩小图形` / `放大图形` / `重置缩放`）。
  - 边界：位移夹在 `(容器尺寸 × (scale − 1)) / 2` 以内，内容永远填满容器、不会被拖丢；1 倍时没有平移。容器尺寸变了（窗口缩放、进出全屏）重新夹一遍；换 html、关闭放大弹窗（`destroyOnHidden` 重建）复位，切到缩放模式时清掉按下的指针（已经放大的比例和位移保留）。`pointercancel` / `lostpointercapture` 结束这一次手势。**不做缩放动画**（跟着手指的东西不能有过渡，重置也是立即复位），所以 `prefers-reduced-motion` 不用额外处理。
  - **全局页面缩放不动**：`index.html` 的 `maximum-scale=1` 是有意的（装进 Tauri / 主屏的应用，双击缩放会破坏固定布局），缩放只作用在可视化内容这一个小容器里，手势层的 `touch-action: none` 也只写在自己身上。已在 Chromium 里实测（2026-12-02）：390×844 触屏模拟下 + / − 按钮 44pt、工具条不溢出，双指捏合 80→220 像素得到 2.75 倍、页面 `scrollY` 仍是 0、`visualViewport.scale` 仍是 1；双击 2 倍 / 复位、ctrl + 滚轮放大、普通滚轮不缩放；放大弹窗里是另一套缩放状态（默认缩放模式），卡片本身保持交互模式。iPad 真机没验证（Safari 的 pointer capture 和触控板捏合）。
- 桌面端不要 WebView 自带的右键菜单（刷新、另存为那一套）：`App` 里把 `contextmenu` 的默认行为拦掉，但输入框 / textarea / contenteditable 里保留，否则连"粘贴"都没有。别在组件里另外再加一份监听。
- 回答里的链接和"参考了 N 个网页"的来源都是普通 `<a target="_blank">`。桌面窗口（Tauri）不处理它，`App` 里的 `openLinksExternally()`（`lib/links.ts`）统一拦下 http(s) 链接，用 `@tauri-apps/plugin-opener` 交给系统浏览器；浏览器里不拦。Rust 端要注册 `tauri-plugin-opener`，权限在 `capabilities/default.json` 的 `opener:default`。
- 讲解细度、思维导图、整理（`prefs.detail`、`components/MindMap.tsx`、`lib/mindmap.ts`、`lib/overview.ts`、`components/OrganizeMenu.tsx`）：输入框左侧「讲解细度」（速览 / 标准 / 详解，`Sender.Header`，不看 capabilities）存进偏好，`App` 的 `contextFor` 经 `clientContext` 带进 `client_context.detail`，标准不发。`show_mindmap` 是 `card` 块：`parseMindmap` 用 `parseOutline` 宽松解析大纲（2 空格一级，容忍 tab、全角空格、`- ` 前缀、跳级；要唯一的根和至少一个子节点），入参流式中显示"正在整理导图…"，解析失败显示"导图内容无效"；`MindMap` 是根在左的横向树（纯 CSS 连线），点节点折叠 / 展开（折叠时显示被藏起的个数），「放大」开 `Modal`。顶栏「整理」菜单（「画成思维导图」「语音概览」，后者要 `tts`）由 `ChatView` 经 portal 放进 `App` 顶栏的 `organizeSlot`；对话里还没有回答或正在生成时不可用。语音概览发 `OVERVIEW_PROMPT`，`ChatView.send(text, images, { speak: true })` 置 `forceRead`，只让这一轮回答不管自动朗读开关都读出来，下一次 `send` 清掉。
- 客户端工具与卡片（`lib/clientTools.ts`、`QuizCard`、`AskStudentCard`）：`ask_question`（出题）、`ask_student`（问学生）、`view_board`（看画板）没有服务端实现，由前端的 `onToolCall` / `addToolOutput` 回填结果；`show_visual` 在服务端立即返回，前端按它的工具入参渲染（见“沙箱可视化”）。`answerBlocks` 里 `ask_question` / `ask_student` / `show_visual` / `propose_action` 是单独的 `card` 块（不进思维链），`view_board` / `remember` / `forget` / `set_profile` 仍进思维链。
  - 出题卡：入参不合法（选项不是 2–5 个、`answer` 不是整数或越界）显示"这道题出错了"，可跳过。点选项在本地立即揭晓（对错、解析、概念），同时回填 `{choice, elapsed_ms}`；跳过回填 `{skipped: true}`。`elapsed_ms` 只在**这次挂载里亲眼看到卡片变成可答**时才发：计时从 input-available 开始，点击用 `event.timeStamp` 算差；挂载时 `initialMessages` 里就有的卡（重开历史会话）不计时，所以不会带一个巨大的耗时去污染后端的 FSRS 评分。
  - 询问卡：停靠在 `.chat-input` 里、输入框上方，不抢焦点；0–5 个选项，`allow_text` 时多一个文字框，"以后再说"回填 `{skipped: true}`。答完卡片消失，消息里只留一行淡色小字（`ask-note`：AI 问了…；你答…）。
  - 自动续跑：`sendAutomaticallyWhen` 用 `lib/messages.ts` 的 `resumeTrigger`——最后一条助手消息的最后一个 part 是客户端工具（ask_question / ask_student / view_board）且已有输出、同消息内没有还在等输入的客户端工具时才续跑；`show_visual` 和服务端工具不触发，被跳过的题照常触发。`ChatView` 另有 `resumed` 集合记下已续跑过的 toolCallId，模型这一轮没回话也不会重复触发。
  - 学生没回答就直接发新消息：`skipPending` 用 `setMessages` 把没答的 ask_question / ask_student 直接改成 `output-available + {skipped: true}`，不走 `addToolOutput`（后者会触发自动续跑，一条新消息就会发出两次请求）。
  - `client_context`：每次 `/chat` 请求体带 `client_context: {local_time, board?, file?}`（`lib/chat.ts` 的 `createTransport(getContext)` 在 `prepareSendMessagesRequest` 里手动带齐 id / messages / trigger / messageId / body）；`local_time` 是带时区偏移的本地 ISO，`board` 只在主会话画板有笔迹时带（笔数、更新时间），`file` 是阅读器里打开的文件名，PDF 另带 `page`（`PdfPages` 的第二个 IntersectionObserver 按露出高度选最大的一页，页码变了才经 `onPage` 交给 `App`）。子会话不带 `board`。
  - `view_board`：`onToolCall` 调 `App` 传下来的 `onViewBoard`，把画板（和「画板」按钮同一个 `boardImage`，宽 840）导出成 PNG，回填 `{kind: 'binary', media_type: 'image/png', data}`；画板空、没有 `onViewBoard` 或导出失败回填 `{empty: true}`。存历史时（`forStorage`）把这张图换成"（画板图片已省略）"，不然 IndexedDB 里每次看画板都留一整张 base64。
- 性能：回答气泡（`.bubble-answer`）带 `content-visibility: auto` 和 `contain-intrinsic-size: auto 240px`，看不见的回答不排版。2026-12-01 在浏览器里造了 31 轮长回答验证：滚动高度没有漂移，贴底和上翻不强拉，选区操作条位置正确。注意它和前面 markstream 根节点上的 `content-visibility` 覆盖是两回事，别互相影响。
- `ChatView` 里贴底滚动用 `stickRef`：用户往上翻看时不强制滚到底。改动消息列表时保留这个行为。离开底部（`lib/scrollLatest.ts` 的 `distanceFromBottom` / `shouldShowLatest`，阈值 120px 再加输入区高度，和贴底判断同一个数）时，消息区右下角浮出「回到最新」（`ArrowDownOutlined` + 文字，`position: absolute` 在 `.chat` 里、`bottom: calc(var(--input-h) + 8px)`，z-index 4 在输入区 5 之下，不遮输入框和画板停靠区；触屏 44pt，键盘 Enter / Space 可点，`aria-label` 带条数）。离开时记下最后一条消息的 id 和文字长度：之后有新消息就写「N 条新消息」，同一条回答还在流式增长就给一个小圆点 +「回到最新」，不做已读未读。点击、发送新消息、切换 / 重开会话都恢复贴底（点完到滚到底之前用 `LATEST_SNAP_MS` 忽略滚动事件，否则平滑滚动途中按钮会闪回来）；`prefers-reduced-motion` 时滚动用 `behavior: "auto"`，否则 `smooth`。滚动监听用 `requestAnimationFrame` 合并成一帧一次，欢迎页 / 内容不够长时不出现。

## AI 建议与受控动作（阶段五）

- 目标：让 AI「掌控软件」但不给它任意脚本。模型只能**建议**，学生点「好」之后由前端调用已有的界面入口；后端不执行任何动作、没有新接口、没有新的不可逆操作（不开端口、不写库、不删除、不发外部消息）。
- 工具 `propose_action`（`services/actions.py`、`agents/tools.py` 的 `_register_external_tools`）是**外部工具**：校验入参后 `raise CallDeferred` 结束这一轮，前端渲染成建议卡。入参 `{action, title, detail}`：
  - `action` 是白名单 `Literal`：`open_learning`、`open_plan`、`open_bank`、`open_notebook`、`open_profile`、`open_settings`、`start_review`、`start_quiz`、`new_conversation`。每个动作做什么写在 `ACTIONS`（工具描述和提示词都从它取），加动作要同时改前端 `lib/actions.ts` 的 `ACTION_NAMES`。
  - `title` 1–40 字、`detail` 1–160 字（`StringConstraints` 去空白后校验），超限或不认识的 action 都交给 pydantic 打回，模型收到 `ModelRetry` 重来。
  - 限次：一个对话最多 2 张建议卡（数 `ctx.messages` 里真正交到学生面前的调用，**被忽略的也算**，否则会反复弹）；同一个 action 在一个对话里只提一次。两条都抛 `ModelRetry` 并说明原因。
  - 接在 `register_tools` 里**总是注册**：九个动作都是界面入口，不看记忆 / 题库 / 视觉开关；打不开的那些由前端按 `/capabilities` 判（见下）。
- 提示词 `SUGGEST`（`agents/prompts.py`，总是拼入）：只在这条回答真的解决问题且下一步明显有价值时建议，或在功能就在软件另一处时指路；不寒暄、不写「加油」「继续保持」这类空话；不承诺已经执行（「不要说已经帮你打开了」），一次回答最多一条、同一个入口不提第二次、学生拒绝过就不再提。
- 前端 `lib/actions.ts`：`parseAction` 校验白名单和长度（流式中 / 非法返回 `undefined` → 卡片显示「这条建议无效」），`parseActionOutput` 读 `{accepted: bool}`，`planAction(action, {capabilities, dueNames})` 把动作映射成界面要做的事（打开抽屉的哪个页签 / 哪个整屏面板 / 新会话带什么开场白），做不到时返回 `{kind: "unavailable", message}`。
- 卡片 `components/ActionSuggestionCard.tsx`（`card` 块，和题卡一样不强制弹 Modal）：图标 + 标题 + 说明 + 「好，带我去 / 不用了」。接受时回填 `{accepted: true}` 并调用 `App` 的 `onAction`；拒绝只回填 `{accepted: false}`。回填后卡片收成一行淡色记录（「已打开学习计划」「已忽略这条建议」，功能不可用时是「这个功能现在不可用」），不回填第二次、不会因为重渲染再执行一遍（`settled` ref）。重开历史会话时按 `output` 显示同样的记录。
- 入口映射（只调已有函数）：`open_learning` → 学习抽屉「学情」、`open_plan` → 学习抽屉「计划」、`open_bank` → 真题抽屉、`open_notebook` → 笔记本抽屉、`open_profile` / `open_settings` → 整屏面板、`start_review` → 新会话 + `reviewPrompt(dueNames)`（没有到期项时给一句通用开场白）、`start_quiz` → 新会话 + 「考我一道题。」、`new_conversation` → 新会话。`App.runAction` 先 `resetViews()` 收掉画板 / 阅读器 / 子会话，再打开目标；`learning` / `bank` / `quiz` 关掉时 `message.info` 说一句，不报错、不崩。
- **不续跑**：`resumeTrigger` 的 `CLIENT_TOOLS` 里没有 `propose_action`（界面已经过去了，不需要模型再说一句），所以接受或拒绝之后不会自动再发请求。`skipPending` 把没理会的建议卡标成 `{accepted: false}`（题和询问仍是 `{skipped: true}`），学生直接发下一句时不会卡住。
- 后端读历史时（`exercises.present_history`）把结果翻成一句话：接受 →「学生点了「好」，界面已经打开了那个地方（是界面打开的，不是你）」；忽略 / 形状不对 →「学生没接受这条建议，不要再提同一件事」。压缩时（`summary_line`）留一行「建议过：标题（学生接受了 / 没接受）」。
- 测试：`tests/test_action_suggestions.py`（交给前端并结束这一轮、无学习 / 题库也注册、第三次被拒、同入口去重、五种入参不合格、三种结果的措辞）、`test_prompts.py`（SUGGEST 总是拼入、名字对得上）；前端 `lib/actions.test.ts`、`components/ActionSuggestionCard.test.tsx`、`MessageList.test.tsx` / `messages.test.ts`（成块、不续跑、skipPending）、`ChatView.test.tsx`（接受调 `onAction` 且不续跑、拒绝只回填、没理会就发新消息）。

## 会话学科分类（阶段五）


- 接口 `POST /classify`（`api/classify.py`，同一访问令牌）：`{text, title?}` → `{subject, topic, confidence, source}`。历史会话存在前端本机，后端没有会话存储，所以分类只看这一次的提问文字和一小截标题；`text` 1–2000 字、`title` ≤80 字，额外字段拒绝（422）。
- `subject` 是 `politics` / `math2` / `english2` / `cs408` / `other`；`topic` 是 ≤20 字的考点名（如「极限」「剩余价值」「进程管理」「长难句」，`other` 时是「其他」）；`confidence` 0–1；`source` 是 `ai` 或 `heuristic`。
- 逻辑在 `services/conversation_topics.py`：`heuristic(text)` 是纯函数，按各科专有关键词（数学的极限 / 导数 / 积分 / 矩阵，政治的马原 / 剩余价值 / 唯物，英语的翻译 / 作文 / 长难句，408 的数据结构 / 进程 / TCP …）的命中数和最长关键词选科目，「题」「怎么」这类普通词不算关键词，confidence 只给 0.3–0.5；`classify(model, text, title=..., model_settings=..., max_wait=8)` 用 `run_once(..., output_type=Classification)` 让模型做一次结构化输出，提示词写清四科边界、topic 只写考点名、拿不准选 other。模型报错、超时、输出校验失败、topic 为空、置信度不是有限数都退回启发式；越界置信度夹紧、topic 去空白并截到 20 字。
- 固定 8 秒超时（`CLASSIFY_TIMEOUT`），思考用 `quick_model_settings` 的最低档；会话头由文本 sha256 前 16 位派生，不把问题原文当 id 发给网关。离线 `test` 模型直接走启发式（不发那次调用），所以没配密钥、模型不可用时也是 200 + `source: "heuristic"`，前端不用为它写失败分支。
- 不写库、不记记忆、不缓存跨请求结果（要不要复用由前端决定）。

## 配置页与运行时配置

- 配置来源有两层：环境变量 / `backend/.env` 是基线；配置页保存时把**可编辑项整份**写入 `ASKTOLEARN_CONFIG_FILE`（默认启动目录下的 `data/config.json`，和 `.env` 一样相对启动目录），启动时叠加在基线上。保存过一次后，这些项以配置文件为准；想回到 `.env`，删掉该文件。
- 配置页按使用场景分组导航：概览（连接状态与访问令牌）、模型与回答（LLM、联网工具、长对话压缩）、语音（STT / TTS）、题库（导入报告、待校对、主观题评分表）、语义检索（嵌入服务与索引覆盖率）、记忆与学习（长期记忆开关、条数上限、记忆库路径只读）、服务与环境（只能用环境变量的项、访问与安全说明）。导航项是 `<a data-nav="键" href="#键">`，分组是 `<section data-section="键">`；`admin.js` 只切 `hidden` 和 `aria-current`，以 URL hash 为状态（刷新、前进后退都回到同一组），**所有字段始终留在 DOM 里**，所以保存仍是整份提交、切分组不丢未保存的输入。桌面（≥ 900px）是左侧导航，窄屏 / iPad 竖屏是顶部横向滚动的 tab（`data-nav-narrow="scroll"`，标签不截断，当前项自动滚进可见范围）；保存按钮和状态固定在底部，切分组后仍然可见。新增设置项时放进 `<section data-section>` 里的某张卡片即可，字段同步测试会检查每个 `data-field` / `data-secret` 都落在已声明的分组里。
- 可编辑项见 `runtime.py` 的 `VALUE_FIELDS` 和 `SECRET_FIELDS`：LLM（接口类型、模型、地址、密钥、思考强度、User-Agent、会话头、是否支持图片）、STT、TTS（含声音克隆的 `ref_audio` / `ref_text`）、联网工具（搜索引擎及其密钥、是否允许抓取网页）、语义检索（嵌入接口的地址、模型、密钥、维度、查询侧 instruction）、长对话压缩（开关、`llm_context_tokens`、`compaction_ratio`、`compaction_timeout`）、记忆与学习（`memory_enabled`、`memory_max_notes`）。监听地址、端口、访问令牌、跨域来源、体积上限**只能用环境变量**：运行中改它们可能把自己锁在外面或暴露服务。记忆库路径 `memory_path` 同样只能用环境变量（`ASKTOLEARN_MEMORY_PATH`）：页面上误把它指到镜像层里的路径，容器重建一次笔记就全没了；摘要文件路径 `ASKTOLEARN_COMPACTION_PATH` 也一样；其余见 `.env.example`。
- 记忆与学习组：勾上 `memory_enabled` 并保存，`Services` 就重建出记忆、掌握度、错题本、笔记本、计划、问卷和学习分析这几个 store，`/capabilities.learning` 随之变真，前端切换窗口（重新取 `/capabilities`）后学习入口出现；取消勾选则接口回到 501、入口消失。`memory_max_notes` 限 1–1000（默认 50），越界 422。开关和条数上限写进 `config.json`，重启后保持。**没有 `memory_path` 时打开开关会 422**（`Settings` 的 `_memory_needs_a_file`），页面上的「记忆库路径（只读）」会提前说明；路径为空时也写一句"开启会失败"。`/capabilities.learning` 不需要额外通知：它每次请求都读当前的 `Services`。
- `GET /admin/api/config` 除了 `values` / `secrets_set` / `config_file`，还返回只读信息（不含任何密钥）：`paths: {memory, compaction, bank, bank_assets, bank_report}`，每项是 `{path, exists, modified_at}`（`modified_at` 是 ISO 8601、带本机时区，文件不存在时是 null），以及 `bank_ready`（和 `/capabilities.bank` 同一判据）。页面据此显示记忆库路径与状态、导入报告文件时间，并决定「刷新导入报告」能不能点。老客户端忽略这些字段即可。

- 思考强度（`llm_thinking`）只是默认值：前端可以为每条消息另选一次，值随 `/chat` 请求体的 `thinking` 发来，`chat.py` 校验后交给 `build_model_settings`，比配置里的默认值优先。其他方言收到这个字段返回 400（不让前端以为已经生效），不认识的值返回 422。
- 保存流程：先在候选设置上完整校验并构建 `Services`（失败返回 422，配置文件和运行中的服务都不变），再原子写文件（临时文件 + 替换，尽量 0600），最后整体替换 `app.state.services`。请求读取服务的地方都通过 `api/deps.py` 的 `get_services`，不要缓存 `app.state` 里的对象。进行中的请求继续用旧对象。
- 密钥只写不读：`GET /admin/api/config` 只返回"是否已设置"。保存时密钥省略 = 保持，空字符串 = 清除，其他 = 替换。配置文件里是明文，所以 `backend/data/` 在 `.gitignore` 里。
- "测试"按钮（`POST /admin/api/test/{llm,stt,tts,web}`）用页面上**还没保存**的值试一次，且只采用被测服务的那一组设置，不改变运行中的配置。LLM 测试会报告是否收到思考内容；STT 用一秒静音；TTS 先合成一份完整音频在页面里试听，再走一遍朗读实际用的流式接口、确认返回的是 WAV；联网用配置的搜索引擎真搜一次；失败时都带上服务端返回的原因（如"参考音频不存在"）。
- 访问控制：`/admin/api` 需要访问令牌（若设置了），并且额外挡掉跨站请求（带 `Origin` 的必须与 `Host` 同源）和 DNS 重绑定（没有令牌时 `Host` 必须是回环地址）。`/admin` 页面本身是不含设置的静态文件，带严格 CSP（只加载同源脚本和样式，禁止被嵌入）。页面里用 `textContent` 展示一切返回内容，不要改成 `innerHTML`。
- 页面底部的「题库」块是只读的报告 + 逐题校对，调的是 `/bank/*`（同一令牌，不是 `/admin/api`）：题库路径和导入都只能用命令和环境变量，不在这里改，改答案会自动标 `verify=manual`（重新导入不覆盖）。
- 没有设置令牌且只监听回环地址时，本机任何程序都能改配置。后端要给 iPad 访问、监听非回环地址时必须设令牌（启动时已强制）。

## 语音与图片约定

- STT 和 TTS 各定义一个 `Protocol`（`services/speech.py`），业务代码只依赖接口。现有实现是 OpenAI 兼容客户端：STT 发 `{base}/audio/transcriptions`，TTS 发 `{base}/audio/speech`。服务端由用户远程部署，目前是 Mac 上的 mlx-audio（`mlx_audio.server`）运行 Qwen3-ASR 和 Qwen3-TTS。
- 后端不跑任何语音模型。`ASKTOLEARN_STT_*`、`ASKTOLEARN_TTS_*` 的 base_url 和 model 必须成对设置，未设置的功能在 `/capabilities` 里为 false，前端隐藏对应按钮。`voice`、`lang_code`、`speed`、`instruct`、`ref_audio`、`ref_text` 只在设置后才发给服务端，取值以服务端模型为准。
- 声音克隆（fish-audio-drama-3）：`ASKTOLEARN_TTS_REF_AUDIO` 是**语音服务器本机上的路径**（形如 `/Users/<用户名>/.mlx-audio/voices/voice.wav`），mlx-audio 服务端用 `os.path.exists` 校验，不存在返回 400；`ASKTOLEARN_TTS_REF_TEXT` 必须是这段音频里说的原话，设了 `ref_text` 就必须有 `ref_audio`。该模型需要 mlx-audio >= 0.6.2，输出 44.1 kHz，磁盘约 22 GB、峰值内存约 26 GB，首次请求要加载模型（后端语音请求超时 120 秒）。带 `ref_audio` 的请求在 mlx-audio 里不走批处理。许可是 Fish Audio Community License，对商用和托管服务有限制，对外提供服务前要读。**克隆请求已在已部署的后端上跑通**（带 `ref_audio` / `ref_text` 返回 200，约 1.7 秒合成 2 秒语音）；声音像不像参考音色，没有人耳确认。若出现 500，可能与 mlx-audio 处理 `ref_audio` 的路径有关，要看服务端日志。
- 注意 mlx-audio 的 STT 端点默认返回 ndjson，后端请求时固定带 `response_format=json`。
- 前端把录音在浏览器里解码并重采样为 16 kHz 单声道 WAV，以原始请求体 POST 到 `/stt`（Content-Type 必须是 `audio/*`），所以后端不需要 `python-multipart`。转写结果填入输入框，不自动发送。点麦克风时先停掉正在进行的朗读（`Composer` 的 `onVoiceStart` → `speaker.stop()`），否则朗读声会被录进去；发送消息时同样会先停朗读。
- 朗读：`SpeechStream` 分句 → `toSpeakable` 清理（代码块、Markdown 标记）→ `texToSpeech` 念公式 → `SentencePlayer` 逐句请求 `/tts`，并预取下一句。后端每次最多接受 1000 字，前端分句后每句不超过约 100 字。
- `/tts` 是流式的：后端用 `stream: true` 请求 mlx-audio，把它的响应原样透传（`audio/wav`，`X-Accel-Buffering: no` 防止反代缓冲）。响应体是若干个首尾相连的**完整 WAV 文件**（mlx-audio 流式时每个 chunk 自带文件头），所以后端不解析也不重新封装。上游返回错误时，在发出响应头之前就转成 502（先取到上游的第一块再返回）。前端 `lib/wav.ts` 的 `WavStreamDecoder` 增量解码：每收到一点就解出 PCM；只支持 16 位整数和 32 位浮点，多声道取平均。
- 播放用 WebAudio（`lib/player.ts`）：每个解码出的片段排进 `AudioContext` 的时间线，一句话的音频边到边播，不等整句合成完。语速用 `lib/stretch.ts` 的 WSOLA 做**变速不变调**（`AudioBufferSourceNode.playbackRate` 会变调，不能用）；语速 1 时不经过它。设置里的语速改变只影响之后到达的片段。
- 浏览器和 WebView 通常要求用户手势才能播放音频。iPad（Safari 内核）上尤其严格：`SentencePlayer` 复用同一个 `AudioContext`，并在点击的同步流程里 `prime()`（`resume()` 并排一个静音采样）解锁。不要改成每句新建 `AudioContext`。
- 各平台的麦克风权限（Windows WebView2、iOS）都要实际验证，不要假设可用。Windows 上 WebView2 默认弹权限提示（已确认麦克风权限状态为 `prompt`，但没有真实点过"允许"录一次音）；iPad 上 `getUserMedia` 需要安全上下文，Tauri iOS 还要在 Info.plist 里写麦克风用途说明。这两项都还没在真机上验证。
- 图片提问：前端把图片缩到长边 1600 px 并转成 JPEG，以 `FileUIPart`（data URI）随消息发送，一次最多 4 张。后端只接受 `data:image/` 的 data URI，拒绝远程 URL（防 SSRF）；`ASKTOLEARN_LLM_VISION=false` 时拒绝所有带文件的请求。`/chat` 请求体上限 32 MiB。
- 已知限制：图片随消息历史每轮都会重新发送，长对话里带图片的消息越多，请求越大；对话持久化和历史压缩（Compaction）做完后要重新评估。

## iPad 约束（现在就要遵守）

- iPad 上不能运行 Python，也不能启动 sidecar 进程。iPad 端只能连接**远程后端**（同一局域网里的桌面端，或云端部署）。iPad 端的设置里只有"后端地址"（和访问令牌），首次启动会自动弹出设置；不提供 LLM、STT、TTS 的任何配置入口。
- 因此前端**不得假设后端在 localhost**：后端地址必须可配置，所有 API 调用走统一的 base URL。
- 桌面端 sidecar 只监听 `127.0.0.1`，端口随机，启动时生成访问令牌并传给前端。
- 后端一旦允许非本机访问，必须有鉴权和 HTTPS。不要为了方便把服务绑到 `0.0.0.0` 且不设鉴权。
- 前端代码保持平台无关：用 Tauri API 的地方集中封装，避免业务组件直接依赖桌面专属能力。

## 安全与隐私

- API Key 只存在后端（环境变量、`backend/data/config.json` 或系统凭据库）。不进前端代码、不进日志、不提交到仓库；配置页接口不返回密钥。
- `.env` 和 `backend/data/` 加入 `.gitignore`，仓库里只放 `.env.example`。
- 用户的提问内容可能涉及个人学习信息：日志默认不记录提问和回答全文，调试需要时再临时开启。
- 不要把用户内容发给配置之外的第三方服务。

## 代码规范

- Python：类型标注完整；`ruff` 负责 lint 和格式化；`pyright` 做类型检查；异步优先（FastAPI + `async`）。
- TypeScript：`strict` 模式；ESLint；不使用 `any`，确需时写明原因。
- 注释只写"为什么"：隐藏的约束、不明显的不变量、针对特定问题的绕行。不写"这段代码做什么"的复述。
- 配置、模型名、提示词不要散落在业务代码里，集中管理。
- 保持改动小而聚焦，不顺手重构无关代码。新增依赖前先确认必要性。

## 测试

- 后端用 `pytest`（异步用 `pytest-asyncio` 或 `anyio`）。
- **测试默认不调用真实模型。** 使用 Pydantic AI 的测试模型（`TestModel`、`FunctionModel`）并禁止真实模型请求，具体 API 以官方文档为准。
- STT、TTS 在测试里用假实现替换（`create_app(settings, stt=..., tts=...)`），OpenAI 兼容客户端用 `httpx.MockTransport` 单独测试。图片用 `FunctionModel` 验证以 `BinaryContent` 到达模型。
- `tests/conftest.py` 清掉 `ASKTOLEARN_*` 环境变量并把工作目录切到临时目录，所以测试里默认的 `data/config.json` 互不影响，也不会读到开发机上真实的配置。测试 `/admin/api` 要用 `TestClient(app, "http://localhost")`（默认的 `testserver` 主机名会被"没有令牌时只允许回环主机"挡掉）；要模拟远程语音服务，替换 `app.state.http_client`。
- 修改 Agent 行为（指令、capabilities）时，补一个覆盖该行为的测试。
- 前端用 `vitest` 测逻辑，关键交互手动验证。UI 改动要实际运行后确认，不能只靠类型检查。真题面板的考点下拉：`lib/bankStats.test.ts` 测 `fetchTopics` 的路径与人话报错、`topicGroups` 的分组 / 平铺 / 上限，`components/BankPanel.test.tsx` 用桩 fetch 测换科目会重取词表（happy-dom 里点 Segmented 的 `input`）。
- 验证流式渲染、图片、语音不需要真实服务：写一个临时的 OpenAI 兼容假服务放在仓库外，提供 `/v1/chat/completions`（SSE 分块；检查收到的 `image_url`）、`/v1/audio/transcriptions`（返回 `{"text": ...}`）、`/v1/audio/speech`（返回 WAV；请求带 `"stream": true` 时分几块依次返回多个各自完整的 WAV），用 `ASKTOLEARN_LLM_BASE_URL`、`ASKTOLEARN_STT_BASE_URL`、`ASKTOLEARN_TTS_BASE_URL` 指向它。
- 浏览器里验证录音：用 `navigator.mediaDevices.getUserMedia` 的替身返回振荡器产生的 `MediaStream`；验证权限被拒时覆盖成抛 `NotAllowedError`。驱动页面的视口太小会让点击失败，先用 `Emulation.setDeviceMetricsOverride` 放大。
- 验证配置页：在仓库外的临时目录启动后端（工作目录决定 `data/config.json` 的位置），用假服务当 LLM / STT / TTS。ego-browser 对这个页面的截图会超时（`Page.captureScreenshot`），改用无头 Edge：`msedge --headless=new --screenshot=<png> --window-size=900,2700 <url>`，交互则用 `page.evaluate` / `page.fill` 驱动并读 DOM。
- 题库：`tests/test_bank_js.py` 测 JS 字面量解析；`tests/test_bank_importers.py` 在临时目录里造出同结构的四科 fixture（含 2023 那种没 `type` 的阅读组、2025 那种整卷没分值的卷子），测题数、题型、答案形状、缺答案、素材复制、坏题只跳它自己、幂等、`manual` 不被覆盖和报告；`tests/test_bank_api.py` 测列表不带答案、判分、`attempt_id` 幂等记账、统计各维度、校对、素材穿越和没导入时的 404；`tests/test_bank_topics.py` 测考点受控词表（按章分组 / 平铺、未知科目为空、作废和重导入后重算、老库补 `chapter` 列并补词表、`/bank/topics` 与 `GET /bank/questions?chapter=`）；`tests/test_bank_grade.py` 用 `FunctionModel` 按「有没有【学生作答】」分别回采分点清单和逐点判定，测采分点生成 / 缓存 / 兜底 / 校对 / 重新生成、`point_score` 的 hit / partial / miss 与半分取整、提示词里必须有的口径关键词（采分点、同义改写、照抄材料、字面相似度）、同义改写命中拿满分与只抄材料每点半分（验证服务端换算）、采分点编号漏 / 重、坐标越界、错误类型、模型看到题干 / 参考答案 / 学生答案 / 图片、图片落盘与 8 MB 上限、vision 关闭 409、同一题 429、超时 503、`viewed_answer` 只存档、文本错题进 `mistakes`、同 `attempt_id` 幂等。真实导入不是测试，数字见"历年真题题库"。
- 题库（模拟考试）：`tests/test_bank_exams.py` 测四科 fixture 的整卷 / 仿真卷题数与分值、考点加权与年份分散、同题不重复、题库单薄时少给题不编题、组卷可复现、考场生命周期（保存 / 反复改 / 交卷 / 批改 / 成绩）、交卷前所有接口的答案隔离、多选严格判分、超时 `late`、图片作答落盘 / 改文字时保留图片 / 8 MB 上限、`llm_vision` 关闭时批改图片 409、docx 是有效 zip 且含 `word/document.xml`、`?answers=1` 交卷前 409、权限与 404 / 409 / 422；作答行为存储 / 未作答也能记 / 交卷后带上 / 交卷时草稿截图落盘；观察生成只调一次、已生成原样返回、写进记忆、未交卷 409、模型返回文本；考试记掌握度那部分直接在 `memory.db` 里断言：交卷后答对的单选题加一次正确、答错的单选进 `mistakes`、多选答错只加概念、没作答的题不记、交卷重发 409 不重复记账，逐题批改按得分率定 Hard（`stability` 对 `fsrs.first_review(HARD)`）和 Again、低分进 `mistakes` 且 `options=[]`、`answer` / `choice` 是 `{"text": ...}`，学习存储关闭时考试照常、`/learning/mistakes` 501。
- 题库（语义检索）：`tests/test_embeddings.py` 用 `httpx.MockTransport` 测嵌入请求（模型、批量、`dimensions`、按 `index` 排序、错误和连不上都变成 `EmbeddingUnavailable`），用假 embedder（字符直方图当向量）测 `embedding_text` / 指纹、建索引只嵌一次、换模型或 `force` 重嵌、改题干重嵌、`limit` 的 `remaining`、作废题不嵌也不出现在结果里、未配置时 501 和 `semantic: false`、嵌入失败退回关键词、关键词 + 语义都中的 `matched: "both"`、只有语义能命中的、结果不带答案、`semantic_search` 工具只在配了嵌入时注册且输出带相关度和参考答案。**不调真实嵌入服务**。
- 验证 Tauri 窗口：启动 exe 前设 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`，再用 CDP 驱动页面和截图。

## 待定事项

在做相关工作前，先和用户确认，不要自行决定：

- 思考强度（`ASKTOLEARN_LLM_THINKING`）的默认值：越深数学越准，但首字越慢，需要用真实题目试过再定
- 是否需要备用模型（V4.1 Flash 不可用时回退；Go 上的 V4 Pro 额度更少）
- 是否引入决策模型 Clef-flash（`mlx-community/clef-flash-4bit`）：它不生成文本，只对给定选项打分，用 `clef_mlx.py serve` 提供 SystemOne API（`POST /v1/systemone`），不是 mlx-audio 的模型，需要在用户的 Mac 上另起一个服务。可用来判断科目 / 题型、是否需要深度思考、是否是批改请求，从而选提示词或思考强度。倾向第一版不加，等有真实使用数据证明需要路由再做；做的话作为可选项（配了地址才启用）。
- TTS 的音色（现用 fish-audio-drama-3 克隆一段参考音频）：克隆音频是否有版权 / 授权问题由用户确认；语速、情绪标签是否使用；STT 是否固定语言
- iPad 端后端的部署方式（局域网连桌面，还是云端）、是否上 HTTPS（影响 iPad 上的麦克风）
- 数据库迁移工具、sidecar 打包后的体积与启动速度
- 记忆与压缩的产品形态：记忆列表已经在个人资料页（查看 / 改 / 删 / 加 / 清空），但开关仍只有环境变量；压缩对用户完全透明。要不要把记忆开关放进设置页、要不要在界面上提示"已压缩 X 轮"、把压缩放进配置页开关
- 访问令牌的安全存储（现在是前端 localStorage，iPad 上需要换成系统钥匙串之类的方案）
- 前端是否要对 Tauri 的 CSP 做限制（现在是 `null`，接入 sidecar 时一并收紧，只允许连接配置的后端）
