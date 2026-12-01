# 学习功能设计（调研结论 + 契约）

调研参考：ChatGPT Study Mode（苏格拉底式提问、分块脚手架式讲解、间隔性小测、记忆个性化）、Khanmigo（引导而非给答案、绑定题库）、Claude Learning mode、Gemini Guided Learning（图表/图示/互动小测、自动生成闪卡/学习指南）、NotebookLM（测验/闪卡/思维导图，每题可"解释"）、Duolingo（Explain My Answer 答题后即时解释、可追问）、Anki FSRS/间隔重复、豆包爱学（错题本 + 知识点掌握度热力图 + 按遗忘曲线推荐复习）、Claude Artifacts（沙箱 iframe 渲染模型生成的 HTML/SVG 做互动可视化）。
结论：本产品面向考研自学，不是课堂；要的是**快**（简练、先结论）、**不跳步**（推导每步有依据）、**能检验**（选择题即时反馈）、**记得住**（间隔复习 + 记忆点）、**看得见**（可视化/动画）。不做苏格拉底式"不给答案"（考研学生要的是高效，不是被反问）。

## 一、提示词（`agents/tutor.py`，拆成按主题的小段，按能力开关拼装）
核心风格（默认简练）：
- 先给结论或答案（1–2 句），再写关键步骤；**不复述题目、不寒暄、不收尾总结重复内容、不"希望对你有帮助"**。
- 计算/证明**不跳步**：每一步写出依据（定理名/公式/变形），省略过程只能出现在学生明确说"我会了"之后。
- 专业名词第一次出现时用一句大白话解释（括号内）；先用具体数字/生活化例子，再抽象成一般形式；例子要小而具体。
- 结尾（讲解类回答）给一行"记住：…"（口诀/易错点/判断条件），一句话，不是总结。
- 学生只追问其中一个点（尤其引用了一段话）：只答这个点，不超过 3–5 句，别重述上下文。
- 题目条件不全先指出缺什么；看不清图直接说；不确定直说，不编造。保留现有的 LaTeX、图片、联网规则。
- 篇幅：默认回答控制在学生一屏能看完；确实复杂的题分"步骤 1/2/3"，每步一小段。
出题（有 ask_question 工具时追加）：
- 讲完一个新知识点后，可以出 **1 道**选择题检验（不是每次；学生明确只要答案/在赶时间时不出；一次对话里连续出题不超过 3 道）；学生说"考我/出题/练习/复习"时按要求出。
- 出题后**立即停止**，不要写答案和解析（工具会展示题目并等学生作答）。
- 题目贴合考研大纲与学生记忆里的薄弱点；干扰项要对应典型错误想法；`concept` 填规范知识点名（如"洛必达法则"），同一知识点前后命名一致。
- 收到作答结果后：答对→一句肯定 + 提一个更深一层的要点或进入下一步；答错→不说教，点出所选项背后的误解，讲正确思路，再出一道变式题复测（最多两次）；跳过→不追问，继续。
可视化（有 show_visual 工具时追加）：
- 讲到适合"看"的内容（函数图像、几何关系、矩阵变换、概率分布、算法过程、数列极限收敛）时，调用 show_visual 给一个小而聚焦的图（单一概念、可拖动滑块或点按钮动起来），再用文字点一句看点；不要为了用而用，一次回答最多一个图。
记忆（保留并扩展）：
- 记忆条目带编号 `[#12]`；学生的情况变了（如已掌握、目标改变）用 `remember(text, replaces=编号)` 更新而不是追加；不再成立的用 `forget(id)`。
- 提示里会列出"薄弱知识点""到期待复习"；学生没有具体问题、只是开场时，可以主动建议复习 1–2 个到期点（给一道题，别讲一大堆）。

## 二、出题工具 `ask_question`（外部工具：前端执行）
pydantic-ai 的 deferred/external tool + Vercel AI SDK 客户端工具（见 pydantic-ai 文档的 Deferred Tools 与 Vercel AI 两节）。
- Agent 的 `output_type` 变成 `[str, DeferredToolRequests]`；`VercelAIAdapter[None, str | DeferredToolRequests]`。工具用 `ExternalToolset` 或 `CallDeferred` 实现，参数校验在服务端（pydantic 模型）：
  `question: str`（Markdown+LaTeX，≤400 字）、`options: list[str]`（2–5 项，每项≤120 字）、`answer: int`（下标，必须在范围内）、`explanation: str`（≤300 字，答完后展示）、`concept: str`（≤30 字，知识点名）。校验失败走 `ModelRetry`/`tool-input-error`，模型会重试。
- 前端输出（提交回去的 tool output）：`{choice: number}` 或 `{skipped: true}`。服务端**自己**用工具入参里的 answer 判对错，不信任客户端的"对错"字段；给模型的结果文本应含：所选项、是否正确、正确答案、概念名。
- 学生没作答就发了新消息：视为跳过（输出 `{skipped: true}`，不额外触发一次自动续跑），然后正常发这条消息。重新打开历史会话时，已作答的题显示作答结果，未作答的仍可作答。
- 压缩（`services/compaction.py`）遇到 ask_question 的 tool part 时，保留一行"出过题：概念/对错"进摘要输入，别整段丢（它是掌握情况的证据；但掌握度本身落在下面的 mastery 表里，不依赖摘要）。

## 三、掌握度与间隔复习（后端 SQLite，和记忆同库不同表）
表 `concepts`：`name`(规范化，UNIQUE)、`attempts`、`correct`、`streak`、`last_at`、`due_at`、`stability`、`difficulty`（原 Leitner 的 `box` 已去掉）；表 `quiz_results`：`tool_call_id`(UNIQUE，幂等)、`concept`、`correct`、`at`。
- 记录时机：`/chat` 收到请求时，扫描 messages 里 ask_question 已有输出、且 `tool_call_id` 还没记录过的，按服务端判定的对错写入（整段历史每次都会重发，所以必须幂等）。
- 复习间隔用 FSRS-5（`services/fsrs.py`，不引依赖）：答错 Again、答对且耗时 > 90 秒 Hard、其余 Good；`due_at = at + 按稳定度算出的间隔`，目标保持率 0.9。最初用的是 Leitner 盒子，阶段三已换掉。
- 提示里注入：最多 5 个薄弱点（正确率低、attempts≥2）和最多 5 个到期点，字数受限（沿用 MAX_MEMORY_CHARS 的思路，总额度别挤掉题目）。
- API（都在访问令牌保护下）：`GET /learning` → `{due: Concept[], weak: Concept[], recent: Concept[], stats: {attempts, correct}}`；`DELETE /learning/concepts/{name}`；记忆：`GET /memory`（已有）、`PATCH /memory/{id}`（改文字）、`DELETE /memory/{id}`（已有）、`DELETE /memory`（清空，已有）。`/capabilities` 增加 `quiz`、`visual`、`board_view`（= vision）布尔（前端据此显示功能）。

## 四、可视化 `show_visual`（展示型工具：后端立即返回"已展示"，前端按入参渲染）
- 入参：`title: str`、`html: str`（一个自包含的 HTML 片段/页面，可含 SVG、CSS、内联 JS；≤ 20KB），`height: int`（200–600，默认 320）。
- 前端用 `<iframe sandbox="allow-scripts" srcdoc=…>`（**不给 allow-same-origin**），并在 srcdoc 里加 CSP `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:`，断网、不能访问父页面；有"放大/全屏"按钮；加载异常或超时（`window.onerror`/postMessage 心跳）显示"图形没能加载"，不影响正文。深色模式下给 iframe 注入 `color-scheme` 和 CSS 变量（背景/文字色）让模型生成的图跟随主题；iPad 上触摸可操作（滑块/按钮要够大——提示词里要求控件 ≥44px）。
- 提示词里给 2–3 个**很短的**范式（函数图像+滑块、SVG 几何图、逐步动画），要求：不依赖外网 CDN、不用 localStorage、自带深浅色适配（用 `prefers-color-scheme` 或前端注入的 CSS 变量）、坐标轴有标注。

## 五、前端
- `components/QuizCard.tsx`：渲染 ask_question 的 tool part（状态 input-streaming 时显示"出题中…"，input-available 时可作答，output-available 显示作答结果：正误高亮 + 解析 + 概念标签）。选项为大按钮（iPad ≥44pt），题干/选项/解析走现有 Markdown 渲染（含公式）；点选后**立即本地揭晓对错与解析**（答案在入参里），同时 `addToolOutput`（`@ai-sdk/react` useChat），`sendAutomaticallyWhen` 让模型接着点评。
- `components/VisualFrame.tsx`：渲染 show_visual（见上）。
- `MessageList` 的 `answerBlocks`/ToolCall 渲染里，ask_question/show_visual 不再进"思维链"工具列表，而是内联渲染成卡片；`lib/messages.ts` 对应调整。
- `ChatView`：`useChat` 加 `sendAutomaticallyWhen`（`lastAssistantMessageIsCompleteWithToolCalls`，仅当最后一个工具是 ask_question 且已作答时）；发新消息时若有未作答的题→先标记跳过。
- `components/LearningPanel.tsx`（"我的学习"，侧栏底部入口，和设置并列）：知识点掌握列表（正确率条、记得约 N%/下次复习时间，可删）、到期复习数、记忆条目管理（改/删/清空）、一键"开始复习"（带着到期概念开一个新对话，发一条固定开场白，模型会照提示词出题）。
- 欢迎页（`EmptyState`）：保留一句话，下面放 2–3 个起手按钮：「复习到期的 N 个知识点」（有到期点时）、「考我一道题」、「讲讲刚才不懂的」（视情况）；点击即发送对应消息。
- 性能：长对话卡顿 → 消息气泡加 `content-visibility: auto; contain-intrinsic-size: auto 240px`（保证选区、滚动位置、粘底逻辑不受影响，需在浏览器验证）。

## 六、主动了解学生（用户追加的要求：必须做）
用户原话：要加强 AI 对用户画板等行为的**主动观察**的动机，尽可能去了解用户，有时候甚至可以**主动弹窗询问**用户一些情况，类似于**后台学习了解用户**。
落地为四件事：

1. **环境感知 `client_context`**：前端在 `/chat` 请求体里带 `client_context`（和 `thinking` 同级）：`{board: {strokes: number, updated_at: ISO字符串} | null, file: {name: string, page?: number} | null, local_time: ISO字符串}`。后端校验后，在每次请求的动态提示里加一两行：「学生现在开着画板（N 笔，X 分钟前改过）」「学生正在读文件《name》第 p 页」「现在是学生本地时间 …」。这样模型知道有东西可看、该不该看。画板没开/没内容时不写。
2. **`view_board` 客户端工具（仅 vision 开启时注册）**：无参数；前端取当前画板导出 PNG，作为工具输出返回（Vercel 的 client-side tool 可以返回图片：`{kind:'binary', media_type:'image/png', data:<base64>}`，见 pydantic-ai 文档 Vercel AI 一节的 "Files from client-side tools"）；画板为空返回 `{empty:true}`。提示词里写明动机和时机：学生在做题/你出了需要写过程的题/学生说"做完了、看看我写的、我这样对吗"时**先 view_board 再点评**，点评要具体到他写的某一步；一轮最多看一次；看到的习惯性问题（总漏符号、跳步、字迹乱、步骤顺序）用 remember 记下。工具输出里的图片只在这一轮用，别让历史越来越大（压缩/保存历史时把该图片替换成占位文字）。
3. **`ask_student` 客户端工具（弹窗询问学生情况）**：参数 `question: str`、`options: list[str]`（0–5 项，0 项表示只收文字）、`allow_text: bool`、`profile_key: str | None`（见下）。前端把它渲染成**停靠在输入框上方的卡片**（像一张小弹窗，不是混在消息里翻不到），有"以后再说"。输出 `{choice?: number, text?: string}` 或 `{skipped: true}`。`profile_key` 给出时，服务端在收到回答后**自动**把答案写进画像（不依赖模型再调一次 remember）。服务端限流（工具内校验，违规走 ModelRetry）：同一次对话里 `ask_student` 最多 2 次；`profile_key` 已有值的不再问；学生跳过过的 key 本次对话不再问。提示词要求：先回答学生眼前的问题，**再**找自然的时机问，一次只问一个，问法随和；别在学生明显赶时间/刚答错的时候问。
4. **学生画像 `profile`（结构化）+ 自由笔记**：表 `profile(key PRIMARY KEY, value, updated_at)`，固定的键（带中文名，写在代码常量里）：`goal`（目标院校与专业）、`exam_date`（考试时间）、`stage`（当前阶段：基础/强化/冲刺）、`subjects`（报考科目）、`study_hours`（每天学习时长）、`level`（各科基础水平）、`style`（喜欢的讲法：简练/详细、爱看图/爱看例子）。工具 `set_profile(key, value)`（模型自己从对话里确认了某项时调用）；提示词里注入「已知画像」和「还不了解的项」（只列前 3 项未知的，给模型一个"想了解"的动机）；有 `exam_date` 时算出倒计时一并注入。笔记 `notes` 沿用，`remember` 增加可选 `kind`（`habit` 做题习惯/常犯错误、`confusion` 卡点/没听懂的词、`other`），带编号，支持 `replaces`、`forget`。
5. **从学生行为里学（提示词层面）**：学生对回答里某个词/步骤发起追问（尤其是"子引用"——引用一段话再问，信号很强）= 这里没懂：用 remember(kind=confusion) 记下"对X没懂"，之后讲到相关内容时主动多解释一句；学生反复答错同一知识点 → 换讲法而不是重复；答题很慢（`elapsed_ms` 大）即使对了也算"不稳"。`ask_question` 的输出增加 `elapsed_ms`（前端从题目出现到点选的耗时），服务端存进 `quiz_results`，掌握度判断用：答对但耗时超过阈值（> 90 秒）按 Hard 排期。
6. 前端："我的学习"面板里有「AI 了解到的你」：画像各项（可编辑/清除，未知项显示"还不知道"，点一下可以自己填）、笔记按 kind 分组（可改/删/清空）。让学生看得见、改得了 AI 记了什么。

## 七、阶段三要点（已实现）

- **FSRS-5 替换 Leitner**（`services/fsrs.py`）：`concepts` 去掉 `box`，加 `stability`、`difficulty`；读时现算 `retrievability`（界面显示"记得约 N%"）。答错 Again、答对且 > 90 秒 Hard、其余 Good；目标保持率 0.9；第一次作答按初始稳定度排期。老库启动时重建表，盒子间隔当初始稳定度。到期总数用 `due_total`，不受列表 20 条限制。
- **错题本** `mistakes`（≤500）：答错的题连同题干、选项、答案、所选、解析一起存；就地重做由服务端判对错，不论对错都按一次新作答记入知识点；答对设 `resolved_at`。
- **笔记本** `bookmarks`（≤500）、**学习计划** `plan_items`（≤300）：同库同开关；`set_plan` 一次替换所有未完成项，每次请求注入一小段今天 / 逾期的任务。
- **讲解细度**：`client_context.detail`（`brief` / `deep`），变成一行提示。**思维导图** `show_mindmap`：缩进大纲，服务端校验节点数、层级、字数，违规带行号让模型重试。
- **画板**：附带（指纹变了才随消息附上）和旁观（`POST /board/glance`，无工具、无记忆的单轮判断，有明显错误才回一句，进程内限流）都默认关。
- 沙箱图形的窗口高度固定、宽度随气泡变，所以 srcdoc 里的脚本会把超出窗口的图压回来（`visualDoc.ts`），提示词范例也改成带 `max-height`。

阶段四（历年真题题库、模拟考试）和阶段五（设置、个人资料、首次问卷、复查回看）的范围、数据源结论与任务见 `docs/TODO.md` 第六、七节；各自确定设计后再补到这里。
