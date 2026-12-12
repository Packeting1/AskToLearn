# 产品改进跟踪

## 用户要求

> 审查整个项目的代码，进行优化整改，包括但不限于界面 ui，体验交互等方面，可以接受大的改动。以使其更适合平板使用，次要适配 pc。

> 提交推送更改

> 还有什么可优化、可增加的功能方面，你自己挖掘和发现。你是开发者也是设计师也是产品经理，做好这个产品的每一处。不需要额外问我，全程由你决定。要以深度使用的用户视角，各个角度进行设计和调整，结合各类市面上软件的优点和痛点和应有的功能进行设计。

> 额外补充一点，我还是觉得目前这个项目的 ai 方面还是太普通，不够深度参与学习和使用。对此也进行调整设计和各角度考虑。为避免当前会话压缩导致丢失我给你的话语和你的进度，你要建立一个 md 文件进行跟踪

> 继续挖掘优化和增强

> 还有其他路径使用也考虑优化

> 继续

## 持续生效的 UI 质量标准

- 所有新增和调整的界面都必须保持商业化成熟产品的完整度，不接受按钮、文本、样式或间距粗略拼凑。
- 沿用项目既有的设计系统，统一操作按钮的层级、尺寸、间距、图标、文案、状态和焦点反馈，避免相同操作在不同路径中呈现不一致。
- 布局、字体、对齐、留白、色彩、边框、阴影和动效必须有明确层次，相邻界面及空、加载、成功、失败、禁用等状态也要统一。
- 平板触控、分屏、横竖屏与键盘弹出时保持操作可达、内容可阅读、交互可预期，PC 作为次要屏幕同样保持排版完整。
- 改动交付前从完整使用路径和多种视口检查，确认组件未被挑出的独立样式破坏统一性，且重要操作有清楚的成功、失败与恢复反馈。

## 2026-12-12 第四轮

本轮为 AI 增加按需读取个人学习证据和收藏原文的能力。

| 工作 | 当前状态 | 验收重点 |
| --- | --- | --- |
| 按知识点查询作答历史 | 已实现 | 返回累计作答与错答次数、最近作答时间、题干、选择、正确选项及耗时。无题库时仍可查询聊天练习历史 |
| 多选题细节 | 已实现 | 合并学习记录和题库作答记录，保留实际选择集合。部分选择仍按服务端真实判分标记为错 |
| 收藏内容检索 | 已实现 | 按关键词或最近收藏查询，向模型提供收藏编号、标题、日期、批注和原文，限制每次返回最多 5 条 |
| 证据引用规则 | 已实现 | 提示模型引用收藏编号，并把收藏视为历史材料。旧作答缺少快照时不猜测选项 |
| 自动验证 | 已完成 | 后端 890 项测试通过，Ruff 检查通过，源码 Pyright 通过，diff 空白检查通过 |

## 2026-12-12 第三轮

基线为 `32d1d73`。正在处理跨路径学习中断问题，覆盖搜索定位、未发送草稿找回、笔记翻页与编辑、按搜索范围导出。

## 2026-12-12 第二轮

基线为 `11bafd2`。本轮已完成作答自评、针对性复盘、学情页续练与日计划联动。

| 之前 | 本轮改动 | 验收结果 |
| --- | --- | --- |
| 猜对也可能显示独立答对 | 增加选填把握度，改选时清除。猜对和不确定时答对记为 Hard，自评传入追问、迁移题和再练提示词 | 测试覆盖旧记录、自评校验、草稿恢复、评分和提示词证据 |
| 在历史中翻找未完成练习 | 学情页直达一条未完成练习，列出最多三个需要复核的考点。每个学情知识点也能发起短练 | 以 21 条历史记录验证续练置顶与跨页去重。新报告显示已独立答对时不再提示旧失误 |
| 刚答错却显示记得约 100% | 上次答错或作答不足三次时展示实际表现，保留到期时间 | 使用隔离数据验证 0/1 显示上次答错，1/1 显示已答对 1 次 |
| AI 无法反馈时看不到已有解析 | 学生可选择暂停或结束并看解析。保留思路，清除短练原始摘录，结束时不再调用模型或重复计分 | 浏览器实测自主复盘，接口测试覆盖重复提交、未作答拦截和报告回读 |
| 报告建议需要手动转抄 | 允许编辑日期和任务后加入日计划，默认本地次日，同日同内容复用原记录 | 浏览器从报告编辑任务后在计划页查到 12 月 13 日记录。自动测试验证失败重试与保留原进度 |

本轮前端 138 个文件、1343 项测试和后端 886 项测试全部通过。TypeScript、ESLint、生产构建、Ruff 检查与格式检查、Pyright 均通过。使用 480×760、820×1180、1024×768 和 1440×900 浏览器视口分段验证上述流程。未用实体 iPad 或真实付费模型。自主复盘需要后端仍可访问。生产入口 gzip 约 800 kB，构建仍提示大包，测试仍有默认本机端口连接被拒和 Node 存储提示。

## 2026-12-12

基线为 `c475cde`。平板是主要使用场景，桌面继续适配。

| 工作 | 当前状态 | 验收结果 |
| --- | --- | --- |
| 平板工作区 | 基线已推送，本轮增加资料页 | 检查 480×760、820×1180、1024×768、1440×900，所测工作区未出现水平溢出 |
| 资料导入、搜索、置顶和恢复阅读 | 已完成 | 浏览器验证 PDF 跳页、重开、置顶与搜索。DOCX 滚到 61% 后刷新，恢复到约 61% |
| 笔记回到资料 | 已完成 | 在 PDF 第 4 页收藏，翻到第 3 页后关闭，从笔记成功回到第 4 页 |
| AI 两题短练 | 已完成开发和模拟验证 | 先回忆、再解释、换情境检验。浏览器走完离线两题与报告，自动测试验证模拟模型输入、判分、历史证据和重试 |
| 暂停、恢复和历史 | 已完成 | 实测未提交的选项、提示和思路可以恢复。自动测试覆盖后台停表、提交后清理、重复请求与第 21 条历史记录 |

### 实现与取舍

- `frontend/src/lib/readingLibrary.ts` 按内容去重，大文件分块计算摘要，同时兼容旧标识。原文件只留在本机，重命名后再次导入保留第一次的名字。浏览器清理站点数据可能丢失本机资料，需保留原件。
- `frontend/src/components/DrillPractice.tsx` 支持从复习建议、学习页、错题、已作答真题、摘录和笔记进入。选段先预览，开始后才发送。文字草稿只留在当前标签页，关闭标签页可能丢失未提交的思路。
- `backend/src/asktolearn/api/drills.py` 与 `services/drills.py` 分阶段生成题目和反馈。学生理由可留空。再练时只带同考点的原始作答证据，避免把模型上次的推测当成事实。报告完成后清除短练表中的原始摘录。
- `backend/src/asktolearn/services/learning.py` 用同一事务更新进度、FSRS 与错题。答对但用提示、改答或用时超过 90 秒记为 Hard。删除短练保留已计入学情的作答和错题。离线示例不计入学情。

### 验证与待复查项

- 后端 `pytest` 886 项通过，Ruff 检查与格式检查通过，Pyright 零错误、零警告。
- 前端 Vitest 138 个文件、1351 项通过。ESLint、TypeScript、生产构建和 Rust `cargo check --locked` 通过。
- 前端全量测试日志有两次连接 `127.0.0.1:8000` 被拒绝和 Node 存储提示，断言全部通过。浏览器验证使用独立离线后端。生产入口约 2555 kB，gzip 约 803 kB，部分分包仍偏大。
- 本轮未调用真实付费模型或使用实体 iPad。后续优先在 iPad 上验证分屏、选区和软键盘，用真实考研样题评估模型的答案准确性、提示泄题率和迁移题质量，再根据实测耗时优化首屏加载。


- 补充子会话正文命中的跳转回归测试，搜索结果保留父会话条目同时把实际命中的子会话 ID 传到定位回调。本次修正后前端全量测试 1351 项、TypeScript、ESLint 和生产构建均通过。构建仍有大体积 JavaScript 分包警告，记为后续性能优化项。

### 设计参考

资料页参考 iPad「文件」的最近项目和 Zotero 的摘录来源。教学流程参考 ChatGPT 学习模式的分步互动和 Khanmigo 的提示，沿用项目已有的 FSRS 间隔复习。

- [iPad 文件使用手册](https://support.apple.com/guide/ipad/view-and-modify-files-and-folders-ipad49b77901/ipados)
- [Zotero PDF Reader](https://www.zotero.org/support/pdf_reader)
- [ChatGPT Study Mode](https://openai.com/index/chatgpt-study-mode/)
- [Khanmigo](https://www.khanmigo.ai/)


## 2026-12-12 Entry bundle optimization

- Deferred rarely used learning, question-bank, drawing-board, reading, profile, exam, survey, settings, and file-viewer screens with route-level dynamic imports. Visited workspace panels remain mounted after their first use to preserve their existing state and behavior.
- Added a shared, accessible loading surface for deferred screens and corrected its Chinese status label using JavaScript Unicode escapes to keep the source stable across Windows shells.
- Updated overlay tests to wait for the rendered screen and focus state inside React `act` before asserting asynchronous route transitions.
- Production entry chunk decreased from about 2,555 kB to 2,158 kB, and gzip decreased from about 803 kB to 682 kB, roughly 15% in both measures. The build still reports other large chunks, including syntax highlighting and diagram dependencies.
- Validation passed for all 138 frontend test files and 1,351 tests, TypeScript, ESLint, and production build. Tests emitted two expected connection-refused messages for the optional local backend at `127.0.0.1:8000`. No physical iPad device was used for this verification.
