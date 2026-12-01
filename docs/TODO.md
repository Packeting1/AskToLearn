# 待办与需求记录

用户提出的需求和建议原样记在这里，做完一条勾一条。压缩会话后以此文件为准。

状态：`[ ]` 未开始，`[~]` 进行中，`[x]` 已完成并提交。

## 一、Bug

- [x] 点击消息顶部的图片没有反应。原因：用户消息里的图片是裸 `<img>`。已改为 antd `Image` + `PreviewGroup`，可放大、多图切换（fbb41a0）。

## 二、产品方向（用户原话要点）

用户此前主要用 Perplexity App 辅助考研学习，这是它的痛点，也是本产品要超越的地方。目标：**一个各方面设计成熟的学习工具，利于学习、快速掌握，不要有太多操作学习成本。** 多查成熟教学产品、AI 产品的优点，综合加入。

Perplexity 的问题：

1. bug 多，上下文一多就卡顿。
2. 练习题目时，要手动截图练习过程和结果再发过去。
3. 对正文追问会污染上下文；只想中途问其中一个点，却跳出一堆文字，把正文顶上去，翻起来很不方便。（已有"子引用"子会话，仍需打磨）
4. 记忆做得差。
5. 说一堆过程，其中很多不懂；它省略过程，默认我会。
6. 举例的逻辑晦涩难懂，专业名词多。
7. 记录不方便。
8. 教学可视化几乎没有，没有动画演示。
9. 没什么记忆点；没怎么记录我的知识掌握情况。
10. 像一个很普通的联网搜索 AI。
11. 回答冗长、不简练。

对本产品的要求与落地方案（阶段二，已全部实现并在浏览器里用真实后端加假模型验证过，设计细节见 `docs/design-learning.md`）：

- [x] **AI 提示词重写**：简练、先结论后步骤、过程不跳步（每步写依据）、术语首次出现用一句大白话解释、先具体例子再抽象、讲解类回答末尾一行"记住：…"、追问只答追问的点、不寒暄不复述。拆成按主题的小段，按能力开关拼装。
- [x] **出题工具 `ask_question`**：AI 出单选题（题干/选项/答案/解析/知识点），前端点选即时揭晓对错与解析，结果回传模型，模型接着点评或出变式题。实现为 pydantic-ai 外部工具 + Vercel AI SDK 客户端工具；学生不作答直接发新消息视为跳过。
- [x] **掌握度与间隔复习**：服务端按作答结果记录知识点（正确率、Leitner 盒子、下次复习时间），提示里注入薄弱点和到期点；`GET /learning`；开场可主动建议复习。
- [x] **记忆管理**：记忆条目带编号，模型可更新/遗忘（`remember(replaces)` / `forget`），界面可改/删/清空。
- [x] **主动了解学生（用户追加）**：加强 AI 对画板等行为的主动观察动机，尽可能了解用户，有时主动弹窗询问，类似后台学习。落地：`client_context`（让模型知道画板/文件/时间）、`view_board` 工具（模型主动看画板并点评）、`ask_student` 弹窗卡片（停靠输入框上方，限流）、结构化学生画像 `profile`（目标/考试时间/阶段/时长/基础/讲法偏好，模型会想了解未知项）、从追问/子引用/答题耗时里学习，"我的学习"里可见可改。
- [x] **可视化 / 动画 `show_visual`**：模型生成自包含 HTML/SVG/JS，前端在 `sandbox="allow-scripts"`（无 same-origin）+ CSP 断网的 iframe 里渲染，可放大，跟随深浅色，iPad 触摸可操作。
- [x] **"我的学习"面板**：掌握度列表、到期复习数、记忆管理、一键开始复习；欢迎页起手按钮（复习到期 / 考我一道题）。
- [x] **长对话卡顿**：消息气泡 `content-visibility: auto`。
- [~] **练习不用手动截图**：画板/阅读器已有雏形；阶段三再做"附带画板"随消息自动发送。
- [x] 调研成熟教学产品和 AI 产品（ChatGPT Study Mode、Khanmigo、Claude Learning mode、Gemini Guided Learning、NotebookLM、Duolingo、Anki/FSRS、豆包爱学、Claude Artifacts）。结论和契约：`docs/design-learning.md`。

阶段三（暂不做）：画板旁观模式（空闲时自动让 AI 看一眼，默认静默）、收藏/笔记本、错题本、思维导图、考试倒计时与学习计划、讲解细度档位、附带画板自动发送、FSRS 替换 Leitner、音频概览。

## 三、改进项（审查 `62da8e1..d27c859` 后提出，用户要求全部做）

### PDF（优先级最高）

- [x] 按页懒渲染：只渲染可见页，离屏页释放 canvas（现在一次渲染 60 页，DPR 2 约 800MB，iPad 会被杀）。去掉 60 页上限。
- [x] 配 `cMapUrl` 和 `standardFontDataUrl`，中文 PDF 才不缺字、选中不乱码（对考研资料影响最大，需实测）。
- [x] 框选截图用 `page.render` 加裁剪，放大到约 3 倍，公式更清晰。
- [x] ResizeObserver 加防抖；`PdfPage` memo。

### 子会话

- [x] 子会话只存分叉点之后的消息，加载时拼上父会话前缀（现在每个子会话都完整复制主会话消息，含图片 data URI，进 IndexedDB）。
- [x] 气泡不再靠 Markdown 重新匹配插进正文某段。改为放在消息末尾，并显示引用前 12 字，多个"顺便一提"才分得清。

### 文件锚点和阅读器

- [x] 锚点 `file:名字:大小` 不稳（同名同大小异内容会混），改内容哈希。
- [x] 文件子会话不再挂在可能还没保存的空主会话上（换会话或重启后找不回）。
- [x] 提问后阅读器不要被关掉：保留阅读器，让抽屉盖在上面（滚动位置、PDF 解析不丢）。
- [x] `FileViewer` 读文件改 object URL，省约 33% 内存。

### 画板

已合并（4b3b684）。清空画板现在可撤销，所以不再同时删除用这块画板开的子会话。整块导出改为只导笔迹范围加白边。

- [x] 笔迹坐标按宽高各自归一化，面板宽高比一变会非等比形变，要修。
- [x] 按下即整笔擦除，加撤销 / 重做。
- [x] Apple Pencil 压感（需改笔迹存储格式，带迁移）。

### 压缩和记忆

- [x] 摘要最长等 60 秒且发生在响应头之前，可能超过 nginx `proxy_read_timeout` 60 秒：降到 20–30 秒，摘要不带思考强度。
- [x] 被压缩区间一变就重新总结：加持久化的滚动摘要。
- [x] 压缩会丢掉工具输入输出：在 AGENTS.md 里写明。
- [x] 记忆没有更新、遗忘机制，也没有管理界面。（并入第二节"掌握度与用户画像"一起设计）
- [x] `add_note` 查重不是原子的：加 `UNIQUE` + `ON CONFLICT`。
- [x] `MemoryStore` 每次操作都建表：只建一次。

### CI（`.github/workflows/ios-ipa.yml`）

已合并（a6f52e8）。验证运行 46670805409 因 macOS runner 排队被取消（非代码问题），重新触发后通过才改为 `[x]`；`tee || true` 一项有保留：退出码非 0 但已生成 xcarchive 时只警告，看过 build.log 再决定是否严格失败；release 拆成独立 job，需打 tag 才能验证。

- [~] `frontend.xcodeproj` 路径写死：用 glob + `test -f`。
- [~] perl 往 pbxproj 每个 `PRODUCT_BUNDLE_IDENTIFIER` 前插设置，可能与已有键重复：改成幂等做法。
- [~] `tee ... || true` 吞掉构建失败：失败时上传 `build.log`。
- [~] `find` 取 `.app` 顺序不确定：锁定 `*.xcarchive/Products/Applications/*.app`。
- [~] 加 `timeout-minutes` 和 `concurrency`。
- [~] `permissions: contents: write` 缩到只在 tag 发布时用。

### 小项

- [x] 选区操作条在 `ChatView` 与 `FileViewer` 重复：抽成 `SelectionToolbar`。
- [x] `history.remove` 为"子会话的子会话"写了传递闭包，子会话不能嵌套，简化。
- [x] 测试缺口（`MessageList`、`FileViewer`、`useSelectionQuote`、`useHistory` 已补；后端并发 `add_note`、压缩带图片 / 工具 part 在 W5 补了）：`MessageList`、`FileViewer`、`useSelectionQuote`、`useHistory`、并发 `add_note`、压缩带图片 / 工具 part。

### 其他已知但未做

- [x] 后端路由 `async def` 里同步调用 SQLite，应放线程池。
- [ ] `AnswerText` 同时收 anchors 和 sessions；子会话 `title` 常量无人读；`useSelectionQuote` 的 pointerup/keyup 可能与 selectionchange 重复。
- [ ] `saveChild` 后 `refreshChildren(session.id)` 用闭包里的旧 id（切会话竞态，窄）。
- [ ] 真机 iPad / iPhone 验证（含 Apple Pencil 压感的手感）（黑边、触控笔工具栏、原生选中菜单）仍未做。

## 四、尚未验证（需要用户在真机上看）

- iPad / iPhone：Apple Pencil 压感手感、软键盘与手写工具栏的视口、系统选中菜单与操作条停靠、沙箱可视化在 Safari 里的表现（`color-scheme` 跟随、触摸拖滑块）。
- Tauri 打包后 PDF 的中文 CMap 路径；iOS CI 结果。
- 新提示词在真实 DeepSeek 网关上的效果（出题时机、是否过度弹窗询问、是否会主动看画板）。已用假模型验证了全部工具链路，没有用真模型。
- `client_context.file` 没带页码（`PdfPages` 没有廉价的当前页接口），要不要加看需求。
- "我的学习"里笔记只能改文字，不能改分类；`dueLabel` 起手按钮里的到期数最多显示 20。
- `App.css` 改主题色时要同步 `lib/visualDoc.ts` 的 `THEMES`。

## 五、工作约定

- 用子代理分工并行；实现要**简练、无冗余、结构合理**。
- 中文沟通，简洁；报告如实。提交消息中文，带 `Co-authored-by: factory-droid[bot] <138933559+factory-droid[bot]@users.noreply.github.com>`。
- 访问令牌只放环境变量 / 命令，绝不写进仓库。用户工作区 `AGENTS.md` 有他自己未提交的 Docker 部署段，提交 `AGENTS.md` 时用 `python C:\Users\Packeting\ego\stage_partial.py` 丢掉那一段，每次提交后要确认 HEAD 里没有令牌。
- 不跑耗时的 bat / Tauri 启动测试；浏览器实测要精简；不动用户在 1420 端口的 vite。
