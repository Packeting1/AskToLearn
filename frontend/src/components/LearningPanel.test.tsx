// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Concept, LearningView, Note } from "../lib/learning";
import { LearningPanel } from "./LearningPanel";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

function concept(name: string, over: Partial<Concept> = {}): Concept {
  return {
    name,
    display: name,
    attempts: 4,
    correct: 3,
    streak: 1,
    box: 2,
    last_at: "2026-12-01T08:00:00+00:00",
    due_at: "2099-01-01T08:00:00+00:00",
    ...over,
  };
}

const PROFILE = [
  { key: "goal", label: "目标院校与专业", value: null, updated_at: null },
  { key: "stage", label: "当前阶段", value: "强化", updated_at: "x" },
];

let view: LearningView;
let notes: Note[];
let calls: { method: string; url: string; body?: unknown }[];
let failNext: string | undefined;

function stubBackend() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input)).pathname;
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ method, url, body });
      if (failNext && method !== "GET") {
        const detail = failNext;
        failNext = undefined;
        return new Response(JSON.stringify({ detail }), { status: 422 });
      }
      if (method === "GET" && url === "/learning") return Response.json(view);
      if (method === "GET" && url === "/memory") return Response.json({ notes });
      return new Response(null, { status: 204 });
    }),
  );
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function mount(handlers: { onReview?: (names: string[]) => void; onChanged?: () => void } = {}) {
  const container = document.createElement("div");
  document.body.append(container);
  act(() => {
    createRoot(container).render(
      <AntApp>
        <LearningPanel
          open
          onClose={() => {}}
          onReview={handlers.onReview ?? (() => {})}
          onChanged={handlers.onChanged ?? (() => {})}
        />
      </AntApp>,
    );
  });
  await flush();
}

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const byLabel = (label: string) => $(`[aria-label="${label}"]`);
// 关掉的气泡确认框还留在 DOM 里，点最后打开的那个。
const confirm = () =>
  act(() => {
    const buttons = document.querySelectorAll<HTMLElement>(".ant-popconfirm .ant-btn-primary");
    buttons[buttons.length - 1]?.click();
  });
const textOfBody = () => document.body.textContent ?? "";

beforeEach(() => {
  calls = [];
  failNext = undefined;
  view = {
    due: [concept("洛必达法则", { due_at: "2020-01-01T00:00:00+00:00" })],
    weak: [concept("泰勒公式", { attempts: 5, correct: 1 })],
    recent: [concept("泰勒公式"), concept("极限的定义")],
    stats: { attempts: 9, correct: 5, concepts: 3 },
    profile: PROFILE,
    exam_days_left: 25,
  };
  notes = [
    { id: 1, text: "常漏负号", created_at: "", kind: "habit" },
    { id: 2, text: "不懂等价无穷小", created_at: "", kind: "confusion" },
  ];
  stubBackend();
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("LearningPanel", () => {
  it("显示概览、倒计时，知识点按薄弱 / 到期 / 最近分组且不重复", async () => {
    await mount();

    expect(textOfBody()).toContain("距考试还有 25 天");
    expect(textOfBody()).toContain("56%");
    const groups = [...document.querySelectorAll(".concept-group")].map((group) => [
      group.querySelector("h4")?.textContent,
      [...group.querySelectorAll(".concept-name")].map((name) => name.textContent),
    ]);
    expect(groups).toEqual([
      ["薄弱", ["泰勒公式"]],
      ["到期", ["洛必达法则"]],
      ["最近", ["极限的定义"]],
    ]);
    expect(textOfBody()).toContain("盒子 2/6 · 已逾期");
  });

  it("到期数和开始复习按钮用后端给的总数", async () => {
    view = { ...view, due_total: 57 };
    await mount();
    expect($(".learning-stats")?.textContent).toContain("57到期复习");
    expect($(".ant-drawer-extra button")?.textContent).toContain("(57)");
  });

  it("没有作答记录时给出空状态，不显示统计", async () => {
    view = { ...view, due: [], weak: [], recent: [], stats: { attempts: 0, correct: 0, concepts: 0 }, exam_days_left: null };
    await mount();

    expect(textOfBody()).toContain("做几道题，这里就会出现你的掌握情况");
    expect($(".learning-stats")).toBeNull();
    expect(textOfBody()).not.toContain("距考试还有");
    expect($<HTMLButtonElement>(".ant-drawer-extra button")?.disabled).toBe(true);
  });

  it("删除知识点要确认，确认后发 DELETE 并刷新、通知外面", async () => {
    const onChanged = vi.fn();
    await mount({ onChanged });

    act(() => byLabel("删除知识点：泰勒公式")?.click());
    await flush();
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);

    confirm();
    await flush();

    expect(calls).toContainEqual({
      method: "DELETE",
      url: `/learning/concepts/${encodeURIComponent("泰勒公式")}`,
      body: undefined,
    });
    expect(calls.filter((call) => call.url === "/learning" && call.method === "GET")).toHaveLength(2);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("点画像一项可以编辑，失焦保存发 PUT；未知项显示\"还不知道\"", async () => {
    await mount();
    expect(byLabel("编辑目标院校与专业")?.textContent).toBe("还不知道");

    act(() => byLabel("编辑目标院校与专业")?.click());
    const input = byLabel("目标院校与专业") as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, " 清华 计算机 ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => input.blur());
    await flush();

    expect(calls).toContainEqual({ method: "PUT", url: "/learning/profile/goal", body: { value: "清华 计算机" } });
  });

  it("没改内容就失焦不发请求", async () => {
    await mount();
    act(() => byLabel("编辑当前阶段")?.click());
    await act(async () => (byLabel("当前阶段") as HTMLInputElement).blur());
    await flush();
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
  });

  it("笔记按类型分组，可以修改、删除、清空，也能新增", async () => {
    await mount();
    const kinds = [...document.querySelectorAll(".note-group")].map((group) => group.getAttribute("data-kind"));
    expect(kinds).toEqual(["habit", "confusion"]);

    act(() => byLabel("编辑笔记：常漏负号")?.click());
    const input = byLabel("笔记：常漏负号") as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "常漏负号和括号");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => input.blur());
    await flush();
    expect(calls).toContainEqual({ method: "PATCH", url: "/memory/1", body: { text: "常漏负号和括号" } });

    const kindSelect = byLabel("分类：常漏负号")?.closest(".ant-select");
    act(() => void kindSelect?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    const option = [...document.querySelectorAll<HTMLElement>(".ant-select-item-option")].find(
      (item) => item.textContent === "卡点",
    );
    act(() => option?.click());
    await flush();
    expect(calls).toContainEqual({
      method: "PATCH",
      url: "/memory/1",
      body: { text: "常漏负号", kind: "confusion" },
    });

    act(() => byLabel("删除笔记：不懂等价无穷小")?.click());
    await flush();
    confirm();
    await flush();
    expect(calls).toContainEqual({ method: "DELETE", url: "/memory/2", body: undefined });

    const add = byLabel("新笔记") as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(add, "想多做真题");
      add.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => $<HTMLElement>(".note-add button")?.click());
    await flush();
    expect(calls).toContainEqual({ method: "POST", url: "/memory", body: { text: "想多做真题", kind: "other" } });

    const clear = [...document.querySelectorAll<HTMLElement>(".learning-subhead button")].find((b) => b.textContent === "清空全部");
    act(() => clear?.click());
    await flush();
    confirm();
    await flush();
    expect(calls).toContainEqual({ method: "DELETE", url: "/memory", body: undefined });
  });

  it("操作失败时提示后端给的原因，并照样刷新", async () => {
    await mount();
    failNext = "知识点名太长";
    act(() => byLabel("删除知识点：泰勒公式")?.click());
    await flush();
    confirm();
    await flush();

    expect(textOfBody()).toContain("知识点名太长");
    expect(calls.filter((call) => call.url === "/learning" && call.method === "GET")).toHaveLength(2);
  });

  it("开始复习把到期的知识点名交出去", async () => {
    const onReview = vi.fn();
    await mount({ onReview });

    act(() => $<HTMLElement>(".ant-drawer-extra button")?.click());
    expect(onReview).toHaveBeenCalledExactlyOnceWith(["洛必达法则"]);
  });

  it("读不到数据时提示，不白屏", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 501 })));
    await mount();
    expect(textOfBody()).toContain("无法读取学习数据");
  });
});
