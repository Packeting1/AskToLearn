# AskToLearn — 开发约束

面向考研学生的 AI 学习软件。项目说明、架构、模块行为、数据模型和接口细节见 [`README.md`](README.md)；界面规范见 [`docs/DESIGN.md`](docs/DESIGN.md)。

本文件只写改代码时必须遵守的约束。

## 文档

- 动手前先读 `README.md`；涉及界面先读 `docs/DESIGN.md`。
- 文档与代码不一致时以代码为准，改完同步更新 `README.md` 和本文件。
- `README.md` 的“待定事项”里的事，先和用户确认，不自行决定。

## 界面、交互与动画

- 做界面、交互、动画、移动端适配或动效评审前，先加载 `.agents/skills/` 里对应的 skill，按它的流程做；不要凭经验直接写。
- 通用方法用 skill；本项目既有的 tokens、动效表和已知取舍以 `docs/DESIGN.md` 和代码为准。skill 的建议如果要改这些既定规则，先和用户确认，并同时改 `App.css` / 代码和 `DESIGN.md`。
- 动效与手势：`animate` 新建 / 修改动画；`choreograph` 多元素编排；`gestures` 拖拽 / 滑动 / 抽屉 / sheet；`animation-performance` 掉帧与性能；`fix-layout-shift` 布局跳动；`apple-design` Apple 风格、弹性动效与材质；`emil-design-eng` 组件细节与 UI 打磨；`mobile-native` 移动端手感；`break-ui` 极端数据测试；`animation-vocabulary` 动效用词。
- 评审与审计：`review-animations` 单个动效评审；`improve-animations` 全项目动效审计；`remove-animations` 删除多余动效；`find-animation-opportunities` 找该加动效的地方。
- 流程与选型：`ask-emil` 不确定用哪个 skill 时先问它；`pick-ui-library` 选 UI 库；`prototype` 快速做多个方案对比；`learn-taste` 把用户的设计纠正沉淀进 `docs/DESIGN.md`；`ego-browser` 在浏览器里验证界面与交互。
- 平台相关：`write-swift` 只在写 Swift（Tauri iOS 原生部分）时用；`animate-expo` 仅用于 Expo / React Native；`ask-sonner` 仅在使用 Sonner 时用（本项目目前用 antd `message`）。
- 未列出的 skill 先读它的 `SKILL.md`，判断不适用再跳过。

## 通用

- 提交消息用中文，不带 `Co-authored-by` 这类自动署名的尾巴（用户要求关掉；`~/.factory/settings.json` 的 `includeCoAuthoredByDroid` 也是 `false`）。
- 改动小而聚焦；不顺手重构无关代码；新增依赖前先确认必要。
- Python 完整类型标注，通过 `ruff` 和 `pyright`；异步优先（FastAPI + `async`）。
- TypeScript `strict`、ESLint；不用 `any`，确需时写明原因。
- 注释只写“为什么”（隐藏约束、不变量、绕行原因），不复述代码。
- 配置、模型名、提示词集中管理，不散落在业务代码里。
- 平台相关能力集中封装，业务组件不直接依赖 Tauri API。
- 前端不得假设后端在 localhost，所有请求走统一 base URL。
- 题库原始数据不进仓库，只存后端数据目录。

## 子代理（仅 OpenCode）

- 在 OpenCode 里派子代理时，必须显式指定模型为 `opencode-go/deepseek-v4.1-flash`（DeepSeek V4.1 Flash 1017），`explore` 和 `general` 都一样。
- 模型参数带推理档位：`model: "opencode-go/deepseek-v4.1-flash#<variant>"`。按任务强度选档：查文件 / 搜索用 `high`；跨模块分析、复杂重构、多步推理用 `max`。
- 推理强度下限是 `high`，不许用 `low`，也不许省略档位。
- 这条只在 OpenCode 下生效；换到其他 harness 时用该环境的默认模型，不要照搬。

## AI 层

- 写 pydantic-ai / harness 代码前先查官方文档（https://pydantic.dev/docs/ai/ ），不凭记忆写。
- `pydantic-ai-harness` 固定到具体小版本；升级时读发布说明并单独提交。
- 只用 `pydantic-ai-slim` + 所需 extras，不装全量包。
- 模型标识、base URL、API Key 来自配置，不写死。
- 一次性模型调用必须走 `services/llm.py` 的 `run_once`，不要手写 `Agent(...).run`。
- 不支持 `thinking` 的方言收到该字段要报错，不能静默忽略；`deepseek` 方言的思考字段和 `reasoning_effort` 要正确。
- 请求头（User-Agent、会话头）统一在 `build_model_settings()` 算全，不要拆开传。
- `api/chat.py` 的 `AI_SDK_VERSION` 必须和前端 `ai` 主版本一致；升级时同时改两边并用真实客户端验证。
- Harness 只用 `Memory` / Compaction / Guardrails / Planning；禁止 `Coder` / `Shell` / `FileSystem` / `LocalWorkspace` 等能读写文件或执行命令的能力。
- 改提示词要同步改对应的段和 `tests/test_prompts.py`。
- 模型能力只通过“建议 + 前端已有入口”扩展；不要给模型任意脚本或直接执行界面动作的能力（生成式界面的 `HtmlView` 是例外，脚本只在库自带的沙箱 iframe 里跑，见“前端”一节）。
- 外部工具继续用 `output_type=[str, DeferredToolRequests]` + `CallDeferred`；新的工具结果要在 `present_history` 里转成模型能读的文字。
- 出题 / 批改 / 考试的对错和分数由服务端判，不信客户端。
- 自编题（`ask_question`）的选项在发给前端前按题目稳定洗牌，正确项不能总在第一个；判分和历史都用洗牌后的同一份 options / answer，不要只在前端换展示顺序。
- 作答记录必须靠 `tool_call_id` / `attempt_id` 幂等，重发历史不能重复记账。
- 短练按练习 ID、题号和版本推进。判分、作答记录、FSRS 与错题同事务更新。离线示例不写学情。复盘前不返回标准答案和解析，换题时只使用原始作答与学生理由作为历史证据。
- 把握度自评可跳过，缺失时保持未知。自主复盘只使用已提交题目的解析，不能再次判分。报告加入日计划需学生确认，并在写事务中检查已有记录。
- 记忆只记学生自己说的，网页 / 工具返回的内容不记。
- 长对话压缩失败不能影响 `/chat`；摘要只发正文，不回写前端历史。
- `/suggest`、`/classify`、`/board/glance` 失败要静默 / 降级，不挡主流程。
- `propose_action` 只建议不执行；`resumeTrigger` 不包含它。参数只用来定位（某年某题 / 某天 / 某页签），和动作无关的参数要丢掉。
- `add_review_concept` / `bookmark_answer` 也只给建议卡；学生点「好」后由前端调用已有接口，不新增模型直写工具。
- 主动提示先过 `lib/teacherSignals.ts` 的阈值、间隔和每场预算；考试模式不请求；`/assist` 不落库、失败静默；关闭记录只存本地摘要。
- 学习分析文本是模型输出，不放进后续提示词。

## 数据与接口

- 用户系统以归一化邮箱为账号主键，密码只存 PBKDF2 摘要；注册必须校验图形验证码、昵称和后端自带头像列表里的文件名。头像文件随后端放在 `static/avatars/`，数据库只记文件名；图形验证码用 `captcha` / Pillow，不手写画字。Redis 是必需组件（`ASKTOLEARN_REDIS_URL` 默认本机 6379）：图形验证码（5 分钟）和登录会话（30 天）只存 Redis，不落 SQLite；连不上返回 503，不降级。Docker 镜像必须自动安装并启动 `redis-server`。
- 用户修改密码走 `POST /auth/change-password`（校验当前密码和新密码 ≥8 位，更新 PBKDF2 摘要）；不提供改邮箱或改头像接口的绕过。
- 后端没有全局访问令牌。普通数据接口统一 `require_current_user`（`Authorization: Bearer <用户会话>`），`/health`、`/capabilities`、`/auth/*`、`/avatars/*` 和 `/admin` 页面公开。用户数据按请求级 `user_context` 的 `user_key` 隔离：记忆 / 学习 / 计划 / 问卷 / 分析 / 摘要用 `ScopedPath` 落到 `users/<user_key>/`，题库的 `attempts` / `exams` / `question_marks` 必须带 `owner` 过滤 / 写入，不能跨用户读到。
- `/admin` 后台账号密码只能来自环境变量 `ASKTOLEARN_ADMIN_USERNAME` / `ASKTOLEARN_ADMIN_PASSWORD`，不写库、不进配置页；`POST /admin/api/login` 换内存后台令牌（带过期，进程重启失效），`/admin/api/*` 校验后台令牌；后台令牌只能用于配置和共享题库管理（由 `require_current_user` 识别成独立管理员伪用户，不读取任何真实用户数据）。没配置后台凭据时登录返回 503。
- 题库列表 / 详情 / 搜索不带答案；交卷前考试接口不能出现 `answer` / `explanation` / `solution` / `correct`。
- 主观题分数只由服务端按命中程度换算，不让模型直接给分。
- 图片只收 data URI（png / jpeg），拒绝远程 URL；取素材要令牌并限制在素材目录内。
- 批改 / 考试写学习记录失败只记日志，不影响接口。
- 配置保存：先校验候选设置并构建 `Services`，失败 422 且不改运行中配置；写文件用原子替换；请求经 `get_services` 取，不缓存。
- 密钥只写不读；日志不记提问 / 回答全文。
- `/chat` 保持 `X-Accel-Buffering: no` 和 `Cache-Control: no-cache`；CORS 放行 DELETE / PUT / PATCH。
- 只能用环境变量的项（监听地址、端口、令牌、CORS、体积、数据文件路径）不要放进配置页。
- 配置页的 `admin.js` 用 `textContent` 展示返回内容，不改 `innerHTML`。
- 生成式界面用 `@openuidev/intelligent-ui-library`，在 `frontend/src/lib/openui/library.ts` 里 `extend` 去掉 YouTube 和 Timer / DatePicker / Code（写死英文）；升级库版本时先看提示词快照多了哪些组件，评审后再放行。`HtmlView` 放行的前提是 iframe 保持 `sandbox="allow-scripts"`（不加 `allow-same-origin`），升级库后看 `GenerativeUI.test.tsx` 里的检查是否还过；`Image` 换成 `lib/openui/image.ts` 那一份，只渲染这条回答的工具结果里出现过的地址（`messages.imageSourcesOf` + `ImageSourcesContext`），别的地址不渲染也不发请求，改这两处时同时看 `GenerativeUI.test.tsx` 和 `MessageList.test.tsx`。`@OpenUrl` 只放 https，模型只能经 `@ToAssistant` 发起提问。

## 前端

- Markdown 只用 `markstream-react`，不要换回 `react-markdown` 一类方案。
- `final` 必须传（流式 false、结束 true）；`htmlPolicy="escape"` 不能放宽。
- 代码块 / Mermaid 继续用 x 的组件，不要换回 markstream 自带实现。
- 回答里的 ```openui 围栏只在 `Markdown.tsx` 的 `CodeBlock` 里认，渲染器懒加载、出错退回代码；改了组件库、示例或规则，要重新生成 `backend/src/asktolearn/agents/openui_lang.txt`（`pnpm exec vitest run src/lib/openui -u`）并一起提交，同步 `tests/test_prompts.py`。复制 / 收藏 / 朗读 / 追问建议的正文先用 `stripGenerativeUi` 去掉围栏。
- 追问建议只来自 `/suggest`（AI 生成，三条方向错开），前端不写死追问句；失败或没就绪就不显示。
- 导航、个人资料和侧栏头像用登录用户的后端头像（`/avatars/<文件名>`）并显示昵称 / 邮箱，不要退回只按目标院校首字生成的字母头像（没有头像时才用 `initial` 兜底）。
- 返回 / 启动一律用固定后端地址 `https://yoswitassistant.mob-mob.com/`（`lib/backend.ts`），移除自定义连接、地址输入和访问令牌输入；请求只带用户/后台登录会话的 `Authorization: Bearer`，没有会话令牌字段。
- 本机多账号数据必须经 `lib/userScope.ts` 加作用域：IndexedDB 用 `scopedDatabaseName`（历史 / 画板 / 资料库），localStorage 用 `scopedStorageKey`（草稿 / 老师记忆 / 折叠状态 / 短练草稿）；新增本机存储键时照做。会话令牌由 `lib/session.ts` 存 localStorage，退出或接口 401 清掉并回登录页。设置页的「修改密码」调用 `/auth/change-password`。
- 新样式从 `App.css` 的 tokens 取颜色 / 圆角 / 间距 / 时长，不写死。
- 不要在运行时切换 antd 的 `motion` token（会重挂整棵组件树）。
- 每个会话复用一个 `AudioContext`，并在用户手势里 `prime()`；不要每句新建。
- 历史只存元数据 + 消息（子会话存分叉后的部分），不存思考过程，不做自动清理。
- 换会话必须换 `useChat` id；继续旧会话沿用同一个 id。
- 浮层开关和 Esc 次序走 `useOverlays`，不要在组件里各写一套。
- 学习、真题、笔记本、资料共用 `StudyPanel`，直接切换时保留主会话。主导航在 950px 起位于左侧，并在窄窗口软键盘展开时让出底部空间。
- 资料库原文件只在本机保存。文件标识要兼容旧摘录和子会话。摘录短练先预览，学生确认后才发送，完成报告后清除短练的原始选段。
- `bankCache` 只缓存只读接口；作答 / 批改 / 考试 / 搜索不缓存；失败不缓存。
- 题库图片带令牌用 `fetch` 取 blob，不能直接 `<img src>`。
- 会话搜索和笔记回跳共用消息定位。未发送草稿只在本机恢复，清空会话时也要取消待写草稿。笔记辨析先预览，提问不附加备注或内部标识。导出沿用 `saveFile`，分页不完整时提示重试。
- 全 app 的加载指示用 `Loading`，不要再写 antd `Spin`。
- 触屏：隐藏 Tooltip、控件 44pt；消息区原生选区交给自绘手柄。
- 整屏浮层用 `--vv-*-safe`；iOS 软键盘不要跟 `offsetTop` 下移。
- iPad 端只做登录 / 注册和账号密码修改，不加 LLM / STT / TTS 的配置入口，也没有自定义后端地址入口。
- 桌面端右键菜单只拦非输入框区域；外链走系统浏览器。
- 后端数据接口必须有用户登录会话、后台必须有环境变量后台登录并配 HTTPS；不要为了省事裸奔暴露数据接口。

## 测试

- 默认不调真实模型；用 `TestModel` / `FunctionModel` 或假实现。
- 改 Agent 行为（指令、能力）必须补覆盖该行为的测试。
- 前端逻辑用 vitest；UI 改动要实际运行后确认，不能只靠类型检查。

## 待定事项

- `README.md` 的“待定事项”里列的问题，先和用户确认再动手。
