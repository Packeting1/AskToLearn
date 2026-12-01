// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Bookmark } from "../lib/notebook";
import { NotebookPanel } from "./NotebookPanel";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

function item(id: number, over: Partial<Bookmark> = {}): Bookmark {
  return {
    id,
    text: `摘录${id}`,
    note: "",
    source: { conversation_id: "local", message_id: "m1", title: "极限" },
    created_at: "2026-12-01T08:00:00Z",
    ...over,
  };
}

let items: Bookmark[];
let calls: { method: string; url: string; body?: unknown }[];

function stubBackend() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ method, url: url.pathname + url.search, body });
      if (method === "GET") {
        const q = url.searchParams.get("q");
        return Response.json({ items: q ? items.filter((i) => i.text.includes(q)) : items });
      }
      return new Response(null, { status: 204 });
    }),
  );
}

async function flush(ms = 0) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

const handlers = { onAsk: vi.fn(), onQuiz: vi.fn(), onOpenSource: vi.fn() };

async function mount() {
  const container = document.createElement("div");
  document.body.append(container);
  act(() => {
    createRoot(container).render(
      <AntApp>
        <NotebookPanel
          open
          onClose={() => {}}
          {...handlers}
          hasConversation={async (id) => id === "local"}
        />
      </AntApp>,
    );
  });
  await flush();
}

const byLabel = (label: string) => document.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const button = (text: string) =>
  [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.replace(/\s/g, "") === text);
const confirm = () =>
  act(() => {
    const buttons = document.querySelectorAll<HTMLElement>(".ant-popconfirm .ant-btn-primary");
    buttons[buttons.length - 1]?.click();
  });
const bodyText = () => document.body.textContent ?? "";
const typeInto = (input: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  calls = [];
  items = [
    item(1),
    item(2, { note: "要背", source: { conversation_id: "gone", message_id: null, title: "旧对话" } }),
  ];
  Object.values(handlers).forEach((fn) => fn.mockReset());
  stubBackend();
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("NotebookPanel", () => {
  it("列出摘录、备注、来源和日期", async () => {
    await mount();
    expect(document.querySelectorAll(".bookmark")).toHaveLength(2);
    expect(bodyText()).toContain("来自《极限》");
    expect(bodyText()).toContain("要背");
    expect(bodyText()).toContain("2026");
  });

  it("没有收藏时给出提示，没有清空按钮", async () => {
    items = [];
    await mount();
    expect(bodyText()).toContain("点「收藏」");
    expect(button("清空")).toBeUndefined();
  });

  it("搜索防抖后带着 q 重新取", async () => {
    await mount();
    typeInto(byLabel("搜索笔记本") as HTMLInputElement, "摘录2");
    expect(calls.some((c) => c.url.includes("q="))).toBe(false);
    await flush(400);

    expect(calls[calls.length - 1]?.url).toBe("/notebook?q=%E6%91%98%E5%BD%952");
    expect(document.querySelectorAll(".bookmark")).toHaveLength(1);
  });

  it("就地改备注发 PATCH 并刷新", async () => {
    await mount();
    act(() => byLabel("编辑备注：摘录1")?.click());
    const input = byLabel("备注：摘录1") as HTMLInputElement;
    typeInto(input, "考点");
    await act(async () => input.blur());
    await flush();

    expect(calls).toContainEqual({ method: "PATCH", url: "/notebook/1", body: { note: "考点" } });
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(2);
  });

  it("删除和清空都要确认", async () => {
    await mount();
    act(() => byLabel("删除收藏：摘录1")?.click());
    await flush();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    confirm();
    await flush();
    expect(calls).toContainEqual({ method: "DELETE", url: "/notebook/1", body: undefined });

    act(() => button("清空")?.click());
    await flush();
    confirm();
    await flush();
    expect(calls).toContainEqual({ method: "DELETE", url: "/notebook", body: undefined });
  });

  it("问问 AI 和考我这个把摘录文字交出去", async () => {
    await mount();
    act(() => button("问问AI")?.click());
    act(() => button("考我这个")?.click());
    expect(handlers.onAsk).toHaveBeenCalledWith("摘录1");
    expect(handlers.onQuiz).toHaveBeenCalledWith("摘录1");
  });

  it("本机有的来源可以点回去，没有的置灰且不能点", async () => {
    await mount();
    act(() => button("来自《极限》")?.click());
    expect(handlers.onOpenSource).toHaveBeenCalledWith({
      conversation_id: "local",
      message_id: "m1",
      title: "极限",
    });

    const missing = document.querySelector(".bookmark-source.missing");
    expect(missing?.textContent).toContain("来自《旧对话》");
    expect(missing?.getAttribute("title")).toBe("这条来自另一台设备上的对话");
    expect(missing?.tagName).toBe("SPAN");
  });

  it("读不到数据时提示", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 501 })));
    await mount();
    expect(bodyText()).toContain("无法读取笔记本");
  });
});
