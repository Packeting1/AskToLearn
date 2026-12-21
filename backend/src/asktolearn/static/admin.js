"use strict";

const TOKEN_KEY = "asktolearn-admin-token";

// 只填写非密钥项；API Key 永远由用户自己输入。
const PRESETS = {
  "opencode-go": {
    llm_provider: "deepseek",
    llm_model: "deepseek-v4.1-flash",
    llm_base_url: "https://opencode.ai/inference/go/openai/v1",
    llm_user_agent: "AskToLearn/0.1",
    llm_session_header: "x-opencode-session",
    llm_vision: true,
  },
  "opencode-zen": {
    llm_provider: "deepseek",
    llm_model: "deepseek-v4.1-flash",
    llm_base_url: "https://opencode.ai/inference/openai/v1",
    llm_user_agent: "",
    llm_session_header: "",
    llm_vision: true,
  },
  offline: {
    llm_provider: "openai",
    llm_model: "test",
    llm_base_url: "",
    llm_thinking: "",
    llm_user_agent: "",
    llm_session_header: "",
    llm_vision: true,
  },
};

const form = document.getElementById("form");
const saveButton = document.getElementById("save");
const saveStatus = document.getElementById("save-status");
const loginBox = document.getElementById("login-box");
const loginUser = document.getElementById("admin-username");
const loginPass = document.getElementById("admin-password");
const loginStatus = document.getElementById("login-status");

const fields = () => form.querySelectorAll("[data-field]");
const secrets = () => form.querySelectorAll("[data-secret]");

/* ── 导航：URL hash 是唯一的状态来源 ──

   约定：
   - 每个分组是一段 <section data-section="键">，键同时是导航项的 href 目标（#键）。
   - 导航项是 <a data-nav="键" href="#键">，当前分组带 aria-current="page"。
   - 切换分组只改 hidden 属性和 aria-current，不会增删 DOM：所有字段始终留在表单里，
     所以「保存」仍然整份提交，切分组也不会丢未保存的输入。
   - 页面刷新、浏览器前进 / 后退都读 location.hash 恢复分组；未知或空的 hash 落到第一个分组。
   - 分组段的 id 是 section-<键>，故意不和 #键 相同，免得浏览器自己滚动到隐藏的段落。 */

const navLinks = Array.from(document.querySelectorAll("[data-nav]"));
const sections = Array.from(document.querySelectorAll("[data-section]"));
const DEFAULT_SECTION = sections.length ? sections[0].dataset.section : "";

function sectionKeyFromHash() {
  const key = location.hash.replace(/^#/, "");
  return sections.some((section) => section.dataset.section === key) ? key : DEFAULT_SECTION;
}

function applySection(key, { focus = false, scroll = false } = {}) {
  let current = null;
  for (const section of sections) {
    const active = section.dataset.section === key;
    section.hidden = !active;
    if (active) current = section;
  }
  for (const link of navLinks) {
    const active = link.dataset.nav === key;
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
    // 窄屏的导航是横向滚动条，深链接进来时要把当前项滚进可见范围。
    if (active) link.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  if (!current) return;
  if (scroll) window.scrollTo(0, 0);
  if (focus) current.focus({ preventScroll: true });
}

function openSection(key, options) {
  applySection(key, options);
  if (location.hash !== "#" + key) location.hash = key;
}

function initNavigation() {
  const nav = document.getElementById("admin-nav");
  if (nav) {
    nav.addEventListener("click", (event) => {
      const link = event.target.closest("[data-nav]");
      if (!link) return;
      event.preventDefault();
      openSection(link.dataset.nav, { focus: true, scroll: true });
    });
  }
  // hashchange 和 popstate 都监听：pushState / 手改地址 / 前进后退的触发方式并不一致。
  window.addEventListener("hashchange", () => applySection(sectionKeyFromHash()));
  window.addEventListener("popstate", () => applySection(sectionKeyFromHash()));
  applySection(sectionKeyFromHash());
}

/* 概览里的只读摘要：只读已经保存在后端的值（fill 之后调用），不额外请求。 */
const overviewSummary = document.getElementById("overview-summary");

function renderOverview(view) {
  if (!overviewSummary) return;
  const values = view.values;
  const both = (first, second) => Boolean(first && second);
  const rows = [
    ["模型", values.llm_model || "未设置"],
    ["接口类型", values.llm_provider === "deepseek" ? "deepseek（可设思考强度）" : "openai 兼容"],
    ["思考强度", values.llm_thinking || "模型默认"],
    ["语音识别", both(values.stt_base_url, values.stt_model) ? "已配置" : "未配置"],
    ["语音合成", both(values.tts_base_url, values.tts_model) ? "已配置" : "未配置"],
    [
      "联网搜索",
      values.web_search === "tavily"
        ? "Tavily"
        : values.web_search === "duckduckgo"
          ? "DuckDuckGo"
          : "关闭",
    ],
    ["网页抓取", values.web_fetch ? "允许" : "关闭"],
    ["长对话压缩", values.compaction_enabled ? "开启" : "关闭"],
    [
      "记忆与学习",
      values.memory_enabled ? "开启（笔记上限 " + values.memory_max_notes + " 条）" : "关闭",
    ],
    ["语义检索", both(values.embedding_base_url, values.embedding_model) ? "已启用" : "未启用"],
  ];
  overviewSummary.replaceChildren();
  for (const [term, value] of rows) {
    const dt = document.createElement("dt");
    dt.textContent = term;
    const dd = document.createElement("dd");
    dd.textContent = value;
    overviewSummary.append(dt, dd);
  }
}

/* 只读信息：记忆库、摘要库、题库和导入报告的路径与文件时间。全部来自 GET /admin/api/config
   新增的 paths / bank_ready 字段，页面上不给改（路径只能用环境变量设置）。 */
let readOnly = null;

function formatTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString();
}

function setText(el, text) {
  if (el) el.textContent = text;
}

function bankReady() {
  return Boolean(readOnly && readOnly.bank_ready);
}

function pathOf(name) {
  return (readOnly && readOnly.paths && readOnly.paths[name]) || null;
}

function renderMemoryPath() {
  const pathEl = document.getElementById("memory-path");
  const stateEl = document.getElementById("memory-path-state");
  if (!pathEl || !stateEl) return;
  const info = pathOf("memory");
  if (!info || !info.path) {
    pathEl.textContent = "（没有配置路径）";
    stateEl.className = "fail";
    stateEl.textContent =
      "没有记忆库路径，开启会失败：先在启动环境里设置 ASKTOLEARN_MEMORY_PATH，再打开开关。";
    return;
  }
  pathEl.textContent = info.path;
  stateEl.className = "";
  stateEl.textContent = info.exists
    ? "文件已存在，最后修改 " + formatTime(info.modified_at)
    : "还没有这个文件：开启后第一次用到时新建。";
}

function renderReportPath() {
  const el = document.getElementById("bank-report-info");
  const button = document.getElementById("bank-refresh");
  if (el) {
    const info = pathOf("bank_report");
    if (!info || !info.path) {
      el.textContent = "报告文件：没有配置路径（ASKTOLEARN_BANK_REPORT），没法读导入报告。";
    } else if (!info.exists) {
      el.textContent = "报告文件：" + info.path + " · 还没有生成";
    } else {
      el.textContent = "报告文件：" + info.path + " · 更新时间 " + formatTime(info.modified_at);
    }
    if (readOnly && !readOnly.bank_ready) {
      el.textContent += "（还没导入题库：先在后端跑导入命令）";
    }
  }
  if (button) button.disabled = !bankReady();
}

function renderReadOnly(view) {
  readOnly = view;
  renderMemoryPath();
  renderReportPath();
}

function authHeaders() {
  const headers = { "Content-Type": "application/json" };
  const token = sessionStorage.getItem(TOKEN_KEY);
  if (token) headers.Authorization = "Bearer " + token;
  return headers;
}

function describe(data, status) {
  const detail = data && data.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) return detail.map((item) => item.msg).join("；");
  return "请求失败（HTTP " + status + "）";
}

async function request(method, path, body, base = "/admin/api") {
  let response;
  try {
    response = await fetch(base + path, {
      method,
      headers: authHeaders(),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("无法连接后端，请确认它还在运行");
  }
  const data = await response.json().catch(() => null);
  if (response.status === 401) {
    // 登录框在「概览」里，被拒时把那个分组调出来，否则用户看不到该填哪里。
    loginBox.hidden = false;
    openSection("overview");
    loginUser.focus();
    throw new Error("请先登录后台");
  }
  if (!response.ok) throw new Error(describe(data, response.status));
  return data;
}

function setField(el, value) {
  if (el.type === "checkbox") el.checked = Boolean(value);
  else el.value = value === null || value === undefined ? "" : String(value);
}

function fill(view) {
  for (const el of fields()) setField(el, view.values[el.dataset.field]);
  for (const el of secrets()) {
    const name = el.dataset.secret;
    const isSet = view.secrets_set[name];
    el.value = "";
    el.placeholder = isSet ? "已设置，留空则不修改" : "未设置";
    const clear = form.querySelector('[data-clear="' + name + '"]');
    if (clear) {
      clear.checked = false;
      clear.parentElement.hidden = !isSet;
    }
  }
  document.getElementById("config-file").textContent = view.config_file || "（未配置保存位置，无法保存）";
  renderOverview(view);
  renderReadOnly(view);
}

function collect() {
  const values = {};
  for (const el of fields()) {
    values[el.dataset.field] = el.type === "checkbox" ? el.checked : el.value;
  }
  const keys = {};
  for (const el of secrets()) {
    const name = el.dataset.secret;
    const clear = form.querySelector('[data-clear="' + name + '"]');
    if (el.value) keys[name] = el.value;
    else if (clear && clear.checked) keys[name] = "";
  }
  return { values, secrets: keys };
}

function show(el, ok, title, lines, audio) {
  el.hidden = false;
  el.className = (el.dataset.result ? "result " : "") + (ok ? "ok" : "fail");
  el.replaceChildren();
  const head = document.createElement("div");
  head.className = "title";
  head.textContent = title;
  el.append(head);
  for (const line of lines) {
    const row = document.createElement("div");
    row.className = "extra";
    row.textContent = line;
    el.append(row);
  }
  if (audio) el.append(audio);
}

function describeProbe(target, result) {
  const lines = [];
  let title = result.message;
  if (result.latency_ms !== null) title += " · " + (result.latency_ms / 1000).toFixed(1) + " 秒";
  if (result.ok && target === "llm" && result.thinking !== null) {
    lines.push(
      result.thinking
        ? "已收到模型的思考内容。"
        : "没有收到思考内容：网关可能不返回思考，或思考没有开启。",
    );
  }
  if (target === "stt" && result.ok) lines.push("识别结果：" + (result.transcript || "（空，静音正常）"));
  if (target === "embedding" && result.ok) lines.push("返回 " + result.dimensions + " 维向量");
  if (result.detail) lines.push("服务端返回：" + result.detail);
  return { title, lines };
}

async function runTest(button) {
  const target = button.dataset.test;
  const out = form.querySelector('[data-result="' + target + '"]');
  const body = collect();
  if (target === "tts") body.text = document.getElementById("tts-text").value.trim() || null;
  button.disabled = true;
  show(out, true, "测试中…（首次加载模型可能要等一会儿）", []);
  out.className = "result";
  try {
    const result = await request("POST", "/test/" + target, body);
    const { title, lines } = describeProbe(target, result);
    let audio = null;
    if (result.audio_base64) {
      audio = document.createElement("audio");
      audio.controls = true;
      audio.src = "data:" + result.media_type + ";base64," + result.audio_base64;
      audio.play().catch(() => {});
    }
    show(out, result.ok, title, lines, audio);
  } catch (error) {
    show(out, false, error.message, []);
  } finally {
    button.disabled = false;
  }
}

const embeddingStatus = document.querySelector("[data-embedding-status]");
const embeddingProgress = document.getElementById("embedding-progress");

function percentOf(ratio) {
  const value = typeof ratio === "number" && Number.isFinite(ratio) ? ratio : 0;
  return Math.round(Math.max(0, Math.min(1, value)) * 100);
}

function showEmbeddingStatus(status) {
  const ratio = percentOf(status.coverage);
  setText(document.querySelector("[data-embedding-model]"), status.model || "未配置");
  setText(
    document.querySelector("[data-embedding-dimensions]"),
    status.dimensions ? String(status.dimensions) : "服务端默认",
  );
  setText(
    document.querySelector("[data-embedding-coverage]"),
    "已嵌入 " + status.embedded + " / 共 " + status.questions + " 题（" + ratio + "%）",
  );
  setText(
    document.querySelector("[data-embedding-last]"),
    status.last_indexed_at ? formatTime(status.last_indexed_at) : "还没有建过",
  );
  if (embeddingProgress) {
    embeddingProgress.value = ratio;
    embeddingProgress.textContent = ratio + "%";
  }
  embeddingStatus.className = "hint";
  embeddingStatus.textContent =
    "嵌入状态：模型 " + status.model + "，已嵌 " + status.embedded + " / 共 " + status.questions + " 题";
}

async function loadEmbeddingStatus() {
  if (!embeddingStatus) return;
  try {
    showEmbeddingStatus(await bankRequest("GET", "/embeddings/status"));
  } catch (error) {
    setText(document.querySelector("[data-embedding-model]"), "—");
    setText(document.querySelector("[data-embedding-dimensions]"), "—");
    setText(document.querySelector("[data-embedding-coverage]"), "—");
    setText(document.querySelector("[data-embedding-last]"), "—");
    if (embeddingProgress) embeddingProgress.value = 0;
    embeddingStatus.className = "hint fail";
    embeddingStatus.textContent = "嵌入状态：" + error.message;
  }
}

/* 建索引的分批循环。

   后端一次只做 `limit` 道题（真正嵌了多少才算数），要循环到 remaining 为 0。
   强制重建（force）也一样收敛，但每批都从最前面扫起、每道题都重嵌，所以比普通建索引贵。
   两道保险，防止任何一边写错时页面一直转：
   - 最多 MAX_INDEX_ROUNDS 批（200 批 × 200 题 = 4 万题，现在题库只有 1710 题）；
   - 最多 MAX_INDEX_MS 毫秒（半小时）。
   另外只要某一批「已嵌 0 题」且 remaining 没有减少，就当没有进展停下，不再假装在跑。 */
const INDEX_BATCH = 200;
const MAX_INDEX_ROUNDS = 200;
const MAX_INDEX_MS = 30 * 60 * 1000;

function setIndexButtons(disabled) {
  for (const el of form.querySelectorAll("[data-index]")) el.disabled = disabled;
}

async function runEmbeddingIndex(button) {
  const force = button.dataset.force === "1";
  if (
    force &&
    !confirm(
      "强制重建会重新嵌入全部题目：耗时更长，并按题数再消耗一次嵌入服务的额度（可能产生费用）。继续？",
    )
  ) {
    return;
  }
  const out = form.querySelector('[data-result="embedding-index"]');
  const started = Date.now();
  const elapsed = () => Math.round((Date.now() - started) / 1000);
  const title = force ? "强制重建中…" : "建索引中…";
  let embedded = 0;
  let rounds = 0;
  let remaining = null;

  const progress = (done, note) => {
    const lines = [
      "本次已嵌 " +
        embedded +
        " 题 · " +
        (remaining === null ? "剩余数未知" : "剩余 " + remaining + " 题"),
      "已用 " + elapsed() + " 秒（第 " + rounds + " 批）",
    ];
    if (note) lines.push(note);
    show(out, done, done ? title : "先停下了", lines);
  };

  setIndexButtons(true);
  progress(true);
  try {
    for (;;) {
      if (rounds >= MAX_INDEX_ROUNDS) {
        progress(false, "到了批数上限（" + MAX_INDEX_ROUNDS + " 批）：已嵌的计数保留，再点一次会接着做。");
        break;
      }
      if (Date.now() - started > MAX_INDEX_MS) {
        progress(false, "到了时间上限（30 分钟）：已嵌的计数保留，再点一次会接着做。");
        break;
      }
      rounds += 1;
      const body = { limit: INDEX_BATCH };
      if (force) body.force = true;
      const result = await bankRequest("POST", "/embeddings/index", body);
      const stuck = remaining !== null && result.remaining >= remaining && result.embedded === 0;
      embedded += result.embedded;
      remaining = result.remaining;
      if (result.remaining <= 0) {
        show(out, result.failed === 0, force ? "强制重建完成" : "索引完成", [
          "本次共嵌 " + embedded + " 题，失败 " + result.failed + " 题",
          "已用 " + elapsed() + " 秒",
          result.failed === 0 ? "" : "没嵌上的题下次再点会重试；先确认嵌入服务正常。",
        ].filter((line) => line));
        break;
      }
      if (stuck) {
        progress(false, "这一批没有任何进展：检查嵌入服务，然后重试。已嵌的计数保留。");
        break;
      }
      progress(true);
    }
  } catch (error) {
    show(out, false, error.message, [
      "已嵌 " + embedded + " 题后出错，计数保留；再点一次会接着做",
      "已用 " + elapsed() + " 秒",
    ]);
  } finally {
    setIndexButtons(false);
    await loadEmbeddingStatus();
  }
}

async function save(event) {
  event.preventDefault();
  saveButton.disabled = true;
  saveStatus.className = "";
  saveStatus.textContent = "保存中…";
  try {
    fill(await request("PUT", "/config", collect()));
    saveStatus.className = "ok";
    saveStatus.textContent = "已保存，立即生效";
  } catch (error) {
    saveStatus.className = "fail";
    saveStatus.textContent = error.message;
  } finally {
    saveButton.disabled = false;
  }
}

async function load() {
  try {
    fill(await request("GET", "/config"));
    loginBox.hidden = true;
    saveStatus.className = "";
    saveStatus.textContent = "所有分组里的改动会一起保存。";
  } catch (error) {
    saveStatus.className = "fail";
    saveStatus.textContent = error.message;
    if (overviewSummary) {
      overviewSummary.replaceChildren();
      const dt = document.createElement("dt");
      dt.textContent = "连接";
      const dd = document.createElement("dd");
      dd.textContent = error.message;
      overviewSummary.append(dt, dd);
    }
  }
  loadEmbeddingStatus();
}

document.getElementById("preset").addEventListener("change", (event) => {
  const preset = PRESETS[event.target.value];
  if (preset) {
    for (const el of fields()) {
      if (el.dataset.field in preset) setField(el, preset[el.dataset.field]);
    }
  }
  event.target.value = "";
});

for (const button of form.querySelectorAll("[data-test]")) {
  button.addEventListener("click", () => runTest(button));
}
for (const button of form.querySelectorAll("[data-index]")) {
  button.addEventListener("click", () => runEmbeddingIndex(button));
}
form.addEventListener("submit", save);

async function adminLogin() {
  const username = loginUser.value.trim();
  const password = loginPass.value;
  if (!username || !password) {
    loginStatus.textContent = "请填写后台账号和密码";
    return;
  }
  loginStatus.textContent = "";
  const button = document.getElementById("login-use");
  button.disabled = true;
  try {
    const response = await fetch("/admin/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(describe(data, response.status));
    sessionStorage.setItem(TOKEN_KEY, data.token);
    loginPass.value = "";
    loginBox.hidden = true;
    load().then(loadBank);
  } catch (error) {
    loginStatus.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

document.getElementById("login-use").addEventListener("click", () => void adminLogin());
// 登录框在表单里，回车默认会提交整份配置；让它回车等于点「登录后台」。
for (const input of [loginUser, loginPass]) {
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    document.getElementById("login-use").click();
  });
}

/* ── 题库 ── */

const bankStatus = document.getElementById("bank-status");
const bankSummary = document.getElementById("bank-summary");
const bankReview = document.getElementById("bank-review");

async function bankRequest(method, path, body) {
  return request(method, path, body, "/bank");
}

function cell(text) {
  const el = document.createElement("td");
  el.textContent = text;
  return el;
}

function renderBank(report) {
  const totals = report.totals || {};
  bankSummary.replaceChildren();
  const head = document.createElement("p");
  head.className = "hint";
  head.textContent =
    "共 " +
    (totals.papers || 0) +
    " 份试卷、" +
    (totals.questions || 0) +
    " 道题；缺答案 " +
    (totals.missing_answer || 0) +
    " 题，解析失败 " +
    (totals.failed || 0) +
    " 题，素材 " +
    (totals.assets || 0) +
    " 张。导入时间 " +
    (report.generated_at || "未知") +
    "。";
  bankSummary.append(head);

  const table = document.createElement("table");
  table.className = "bank-table";
  const headRow = document.createElement("tr");
  for (const title of [
    "科目",
    "年份",
    "题数",
    "单选",
    "多选",
    "文本",
    "缺答案",
    "解析失败",
    "素材",
  ]) {
    const th = document.createElement("th");
    th.textContent = title;
    headRow.append(th);
  }
  table.append(headRow);
  for (const paper of report.papers || []) {
    const row = document.createElement("tr");
    row.append(
      cell(paper.subject_name || paper.subject),
      cell(String(paper.year)),
      cell(String(paper.questions)),
      cell(String(paper.single)),
      cell(String(paper.multiple)),
      cell(String(paper.text)),
      cell(String(paper.missing_answer)),
      cell(String(paper.failed)),
      cell(String(paper.assets)),
    );
    table.append(row);
  }
  bankSummary.append(table);

  const warnings = report.warnings || [];
  document.getElementById("bank-warnings").hidden = warnings.length === 0;
  const list = document.getElementById("bank-warning-list");
  list.replaceChildren();
  for (const warning of warnings.slice(0, 10)) {
    const item = document.createElement("li");
    item.textContent = [
      warning.subject,
      warning.year,
      warning.where,
      warning.message,
    ]
      .filter((part) => part !== null && part !== undefined && part !== "")
      .join(" · ");
    list.append(item);
  }

  document.getElementById("bank-raw").hidden = false;
  document.getElementById("bank-raw-json").textContent = JSON.stringify(report, null, 2);
}

async function loadBank() {
  if (readOnly && !readOnly.bank_ready) {
    bankStatus.className = "hint";
    bankStatus.textContent =
      "还没导入题库或没有导入报告：用后端命令行导入后，再点「刷新导入报告」。";
    return;
  }
  bankStatus.className = "hint";
  bankStatus.textContent = "读取中…";
  try {
    renderBank(await bankRequest("GET", "/report"));
    bankStatus.textContent = "";
  } catch (error) {
    // 读失败时保留上一次已经渲染的报告，只把错误写在状态行里。
    bankStatus.className = "fail";
    bankStatus.textContent = error.message;
  }
}

/* 「刷新导入报告」：重新读一遍只读信息（报告文件时间会变）和报告本身。
   不在网页里上传题库：源文件和图片有几百 MB，走命令行导入更稳。 */
async function refreshBankReport() {
  const button = document.getElementById("bank-refresh");
  const previous = button.disabled;
  button.disabled = true;
  try {
    renderReadOnly(await request("GET", "/config"));
  } catch (error) {
    bankStatus.className = "fail";
    bankStatus.textContent = error.message;
  }
  await loadBank();
  // 配置没读到时沿用上一次的题库就绪状态，不要把按钮永久禁用。
  button.disabled = readOnly ? !bankReady() : previous;
}

function answerText(question) {
  const answer = question.answer || {};
  if (Array.isArray(answer.choices)) {
    return answer.choices.map((index) => String.fromCharCode(65 + index)).join("");
  }
  return answer.text || "";
}

function metaText(question) {
  return [question.id, question.kind, question.topic, question.verify].join(" · ");
}

function reviewRow(question) {
  const box = document.createElement("div");
  box.className = "bank-item";

  const meta = document.createElement("div");
  meta.className = "bank-meta";
  meta.textContent = metaText(question);
  box.append(meta);

  const stem = document.createElement("div");
  stem.className = "bank-stem";
  const text = question.stem || "（题干在原图里）";
  stem.textContent = text.length > 160 ? text.slice(0, 160) + "…" : text;
  box.append(stem);

  if ((question.images || []).length) {
    const images = document.createElement("div");
    images.className = "bank-images";
    for (const name of question.images) {
      const link = document.createElement("button");
      link.type = "button";
      link.className = "link";
      link.textContent = "图";
      link.title = name;
      link.addEventListener("click", async () => {
        const path = name.split("/").map(encodeURIComponent).join("/");
        try {
          const response = await fetch("/bank/assets/" + path, { headers: authHeaders() });
          if (!response.ok) throw new Error("读不到这张图");
          const blob = await response.blob();
          const img = document.createElement("img");
          img.src = URL.createObjectURL(blob);
          img.alt = name;
          link.replaceWith(img);
        } catch (error) {
          link.textContent = error.message;
        }
      });
      images.append(link);
    }
    box.append(images);
  }

  const row = document.createElement("div");
  row.className = "row";
  const input = document.createElement("input");
  input.value = answerText(question);
  input.placeholder = "答案（选择题填字母，文本题填参考答案）";
  const save = document.createElement("button");
  save.type = "button";
  save.textContent = "保存";
  save.addEventListener("click", async () => {
    save.disabled = true;
    try {
      const updated = await bankRequest(
        "PATCH",
        "/questions/" + encodeURIComponent(question.id),
        { answer: input.value },
      );
      input.value = answerText(updated);
      meta.textContent = metaText(updated);
      bankStatus.className = "ok";
      bankStatus.textContent = "已保存 " + updated.id;
    } catch (error) {
      bankStatus.className = "fail";
      bankStatus.textContent = error.message;
    } finally {
      save.disabled = false;
    }
  });
  const retire = document.createElement("button");
  retire.type = "button";
  retire.textContent = "作废";
  retire.addEventListener("click", async () => {
    retire.disabled = true;
    try {
      const updated = await bankRequest(
        "PATCH",
        "/questions/" + encodeURIComponent(question.id),
        { retired: true },
      );
      box.classList.add("retired");
      bankStatus.className = "ok";
      bankStatus.textContent = "已作废 " + updated.id;
    } catch (error) {
      bankStatus.className = "fail";
      bankStatus.textContent = error.message;
    } finally {
      retire.disabled = false;
    }
  });
  row.append(input, save, retire);
  box.append(row);

  // 改过什么、原来是什么：人工修订都留一条，挂在这道题下面按需展开。
  const history = document.createElement("button");
  history.type = "button";
  history.textContent = "历史";
  const historyBox = document.createElement("div");
  historyBox.className = "bank-history";
  historyBox.hidden = true;
  history.addEventListener("click", async () => {
    history.disabled = true;
    try {
      const data = await bankRequest(
        "GET",
        "/questions/" + encodeURIComponent(question.id) + "/revisions",
      );
      historyBox.replaceChildren();
      const revisions = data.revisions || [];
      if (!revisions.length) {
        historyBox.textContent = "还没有人工修订。";
      } else {
        const list = document.createElement("ul");
        for (const item of revisions) {
          const entry = document.createElement("li");
          entry.textContent =
            item.at +
            " · " +
            item.field +
            "：" +
            (item.old || "（空）") +
            " → " +
            (item.new || "（空）");
          list.append(entry);
        }
        historyBox.append(list);
      }
      historyBox.hidden = false;
    } catch (error) {
      historyBox.hidden = false;
      historyBox.textContent = error.message;
    } finally {
      history.disabled = false;
    }
  });
  row.append(history);
  box.append(historyBox);
  return box;
}

async function loadReview() {
  const verify = document.getElementById("bank-verify").value;
  bankReview.replaceChildren();
  bankStatus.className = "hint";
  bankStatus.textContent = "读取中…";
  try {
    const data = await bankRequest(
      "GET",
      "/review?limit=50&verify=" + encodeURIComponent(verify),
    );
    for (const question of data.questions || []) bankReview.append(reviewRow(question));
    bankStatus.textContent = "共 " + (data.questions || []).length + " 题";
  } catch (error) {
    bankStatus.className = "fail";
    bankStatus.textContent = error.message;
  }
}

document.getElementById("bank-refresh").addEventListener("click", refreshBankReport);
document.getElementById("bank-load-review").addEventListener("click", loadReview);

const rubricStatus = document.getElementById("rubric-status");
const rubricQuestion = document.getElementById("rubric-question");
const rubricJson = document.getElementById("rubric-json");

function rubricPath() {
  const id = rubricQuestion.value.trim();
  if (!id) throw new Error("先填题目 id");
  return "/rubrics/" + encodeURIComponent(id);
}

async function loadRubric() {
  rubricStatus.className = "hint";
  rubricStatus.textContent = "读取中…";
  try {
    const data = await bankRequest("GET", rubricPath());
    rubricJson.value = JSON.stringify(data.rubric, null, 2);
    rubricStatus.className = "ok";
    rubricStatus.textContent =
      "来源：" + data.source + "，更新于 " + (data.created_at || "未知时间");
  } catch (error) {
    rubricStatus.className = "fail";
    rubricStatus.textContent = error.message;
  }
}

async function saveRubric(regenerate) {
  rubricStatus.className = "hint";
  rubricStatus.textContent = regenerate ? "正在重新生成（最多 45 秒）…" : "保存中…";
  let body;
  if (regenerate) {
    body = { regenerate: true };
  } else {
    let rubric;
    try {
      rubric = JSON.parse(rubricJson.value);
    } catch {
      rubricStatus.className = "fail";
      rubricStatus.textContent = "评分表不是合法的 JSON";
      return;
    }
    body = { rubric };
  }
  try {
    const data = await bankRequest("PUT", rubricPath(), body);
    rubricJson.value = JSON.stringify(data.rubric, null, 2);
    rubricStatus.className = "ok";
    rubricStatus.textContent =
      "已保存，来源：" + data.source + "，更新于 " + (data.created_at || "未知时间");
  } catch (error) {
    rubricStatus.className = "fail";
    rubricStatus.textContent = error.message;
  }
}

document.getElementById("rubric-load").addEventListener("click", loadRubric);
// 题库区也在表单里：回车读评分表，不要顺手把配置一起保存了。
rubricQuestion.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  loadRubric();
});
document.getElementById("rubric-save").addEventListener("click", () => saveRubric(false));
document.getElementById("rubric-regenerate").addEventListener("click", () => {
  if (confirm("重新生成会用模型覆盖当前评分表（人工改过的也会被覆盖），继续？")) saveRubric(true);
});

// 导航不依赖网络：先按 URL hash 定好分组，再去读配置。
initNavigation();
// 配置里带着只读路径和「题库是否就绪」，读完再决定要不要读导入报告。
load().then(loadBank);

