// @vitest-environment happy-dom
import { IDBFactory } from "fake-indexeddb";
import type { UIMessage } from "ai";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "./App";
import { openHistory } from "./lib/history";
import { getPreferences, updatePreferences } from "./lib/prefs";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const LEARNING = {
  due: [],
  weak: [],
  recent: [],
  due_total: 0,
  stats: { concepts: 0, attempts: 0, correct: 0 },
  profile: [],
  exam_days_left: null,
};

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
}

interface Backend {
  /** 问卷状态：`none` 会让首启问卷自己弹出来。 */
  survey?: unknown;
  /** `/classify` 的返回；不传就是 404（旧后端）。 */
  classify?: unknown;
}

let host: HTMLElement;
let root: Root;

/** 后端只认下面这几个接口，别的一律 404（界面按「没有这个功能」处理）。 */
function stubBackend({ survey, classify }: Backend = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/health")) return new Response("ok");
    if (url.endsWith("/capabilities")) return json({ learning: true });
    if (url.endsWith("/survey")) {
      return json(survey ?? { status: "done", updated_at: null, sections: [], answers: {} });
    }
    if (url.endsWith("/learning")) return json(LEARNING);
    if (url.endsWith("/memory")) return json({ notes: [] });
    if (url.includes("/plan?")) return json({ items: [], today: "2026-01-01", exam_days_left: null });
    if (url.endsWith("/classify") && classify !== undefined) return json(classify);
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const flush = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

async function mount(options: Backend = {}) {
  const fetchMock = stubBackend(options);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<App />));
  // 健康检查 → 能力 → 学习摘要 / 问卷，串着来的，多等两轮。
  await flush();
  await flush();
  return fetchMock;
}

/** 等真实计时器（补分类的定时器是 800ms）。 */
const sleep = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

/** 轮询等一个条件成立，不去猜后台请求和 IndexedDB 花多久。 */
async function waitFor(check: () => boolean, timeout = 5000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (check()) return;
    await sleep(50);
  }
  throw new Error("超时：条件一直没有成立");
}

const historyMessages = (question: string) =>
  [
    { id: "u1", role: "user", parts: [{ type: "text", text: question }] },
    { id: "a1", role: "assistant", parts: [{ type: "text", text: "先看定义", state: "done" }] },
  ] as UIMessage[];

const text = () => document.body.textContent ?? "";
const sheetTitle = () => document.querySelector(".sheet-title")?.textContent;
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.replace(/\s/g, "") === label,
  );
const row = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button.settings-row")].find((item) =>
    item.textContent?.replace(/\s/g, "").startsWith(label.replace(/\s/g, "")),
  );
const escape = () =>
  act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1024 });
});

afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("浮层的开关", () => {
  it("打开设置后按 Esc 关掉", async () => {
    await mount();
    expect(document.querySelector(".sidebar")).not.toBeNull();

    act(() => button("设置")?.click());
    expect(sheetTitle()).toBe("设置");

    escape();
    expect(document.querySelector(".sheet")).toBeNull();
    expect(text()).not.toContain("后端地址");
  });

  it("个人资料 → 答题记录 → 返回落在个人资料，再返回回到进来时的设置", async () => {
    await mount();
    act(() => button("设置")?.click());
    expect(sheetTitle()).toBe("设置");

    // 从设置里点「AI 的记忆」进个人资料：来路记成设置，返回时还会回到设置。
    act(() => row("AI 的记忆")?.click());
    expect(sheetTitle()).toBe("个人资料");

    act(() => row("答题记录")?.click());
    expect(sheetTitle()).toBe("答题记录");

    act(() => document.querySelector<HTMLButtonElement>('[aria-label="返回"]')?.click());
    expect(sheetTitle()).toBe("个人资料");
    // 画像的定位和来路都带回来了，所以还能再退一层到设置。
    expect(document.querySelector('[aria-label="返回"]')).not.toBeNull();

    act(() => document.querySelector<HTMLButtonElement>('[aria-label="返回"]')?.click());
    expect(sheetTitle()).toBe("设置");

    // 设置没有上一层，Esc 就是关掉。
    escape();
    expect(document.querySelector(".sheet")).toBeNull();
  });

  it("问卷自己弹出来时按 Esc 只关问卷，不关下面的画板", async () => {
    await mount({ survey: { status: "none", updated_at: null, sections: [], answers: {} } });
    expect(document.querySelector(".survey-panel")).not.toBeNull();

    act(() => document.querySelector<HTMLButtonElement>('button[aria-label="画板"]')?.click());
    expect(document.querySelector(".board-panel")).not.toBeNull();

    escape();
    await flush();
    expect(document.querySelector(".survey-panel")).toBeNull();
    // 问卷在最上面，Esc 只归它；画板留着。
    expect(document.querySelector(".board-panel")).not.toBeNull();
  });

  it("关掉画板后焦点回到打开它的按钮", async () => {
    await mount();
    const opener = document.querySelector<HTMLButtonElement>('button[aria-label="画板"]');
    act(() => opener?.click());
    expect(document.querySelector(".board-panel")).not.toBeNull();

    // 先让焦点离开任何控件（画板里点过东西、抽屉关掉后都会落到 body）。
    act(() => (document.activeElement as HTMLElement | null)?.blur?.());
    escape();

    expect(document.querySelector(".board-panel")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("全屏画板先按 Esc 退回侧边，再按一次才关掉", async () => {
    updatePreferences({ ...getPreferences(), boardMode: "full" });
    await mount();

    act(() => document.querySelector<HTMLButtonElement>('button[aria-label="画板"]')?.click());
    expect(document.querySelector(".board-panel.board-full")).not.toBeNull();

    escape();
    expect(document.querySelector(".board-panel.board-full")).toBeNull();
    expect(document.querySelector(".board-panel")).not.toBeNull();

    escape();
    expect(document.querySelector(".board-panel")).toBeNull();
  });
});

describe("侧栏的会话分组", () => {
  it("本机已分组的会话按学科 / 考点显示", async () => {
    const store = openHistory();
    await store.save({ id: "c1", updatedAt: 2, messages: historyMessages("求这个极限") });
    await store.setGroup("c1", { subject: "math2", topic: "极限" });

    await mount();
    await waitFor(() => document.querySelector(".group-label") !== null);

    expect(document.querySelectorAll(".conversation-group").length).toBe(1);
    expect(document.querySelector(".group-label")?.textContent).toBe("数学二");
    expect(text()).toContain("极限");
  });

  it("旧会话在后台补一次分类，侧栏自己归组", async () => {
    const store = openHistory();
    await store.save({ id: "old", updatedAt: 5, messages: historyMessages("求这个极限") });

    const fetchMock = await mount({
      classify: { subject: "math2", topic: "极限", confidence: 0.9, source: "ai" },
    });
    await waitFor(() => text().includes("数学二"));

    const calls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(calls.some((url) => url.endsWith("/classify"))).toBe(true);
    expect(text()).not.toContain("未分类");

    const [saved] = await openHistory().list();
    expect(saved).toMatchObject({ id: "old", subject: "math2", topic: "极限" });
    expect(saved.classifiedAt).toBeTypeOf("number");
  });

  it("旧后端没有 /classify 时保持原来的「最近」列表，不报错也不丢会话", async () => {
    const store = openHistory();
    await store.save({ id: "old", updatedAt: 5, messages: historyMessages("随便聊聊") });

    const fetchMock = await mount();
    await waitFor(() =>
      fetchMock.mock.calls.some(([input]) => String(input).endsWith("/classify")),
    );
    expect(document.querySelector(".ant-conversations-item")?.textContent).toContain("随便聊聊");
    expect(document.querySelector(".sidebar-section-title")?.textContent).toBe("最近");
    expect(document.querySelectorAll(".group-header").length).toBe(0);
    // 分不出来也不会被记成已分类，下次打开还会再试。
    const [saved] = await openHistory().list();
    expect(saved).toMatchObject({ id: "old" });
    expect(saved.subject).toBeUndefined();
    expect(saved.classifiedAt).toBeUndefined();
  });
});
