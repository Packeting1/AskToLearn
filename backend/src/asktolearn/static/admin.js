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
const tokenBox = document.getElementById("token-box");
const tokenInput = document.getElementById("token");

const fields = () => form.querySelectorAll("[data-field]");
const secrets = () => form.querySelectorAll("[data-secret]");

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

async function request(method, path, body) {
  let response;
  try {
    response = await fetch("/admin/api" + path, {
      method,
      headers: authHeaders(),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("无法连接后端，请确认它还在运行");
  }
  const data = await response.json().catch(() => null);
  if (response.status === 401) {
    tokenBox.hidden = false;
    throw new Error("需要有效的访问令牌");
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
    clear.checked = false;
    clear.parentElement.hidden = !isSet;
  }
  document.getElementById("config-file").textContent = view.config_file || "（未配置保存位置，无法保存）";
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
    else if (clear.checked) keys[name] = "";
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
    tokenBox.hidden = true;
    saveStatus.textContent = "";
  } catch (error) {
    saveStatus.className = "fail";
    saveStatus.textContent = error.message;
  }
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
form.addEventListener("submit", save);

document.getElementById("token-use").addEventListener("click", () => {
  sessionStorage.setItem(TOKEN_KEY, tokenInput.value.trim());
  tokenInput.value = "";
  load();
});

load();
