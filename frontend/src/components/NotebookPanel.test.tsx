// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Bookmark } from "../lib/notebook";
import * as files from "../lib/saveFile";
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
/** 置为 true 后下一次 GET 失败一次，再自动恢复，用来测失败重试。 */
let failNextPage = false;
let failNote = false;

function stubBackend() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ method, url: url.pathname + url.search, body });
      if (method === "GET") {
        if (failNextPage) {
          failNextPage = false;
          return new Response("{}", { status: 503 });
        }
        const q = url.searchParams.get("q");
        const limit = Number(url.searchParams.get("limit") ?? 50);
        const offset = Number(url.searchParams.get("offset") ?? 0);
        // 和后端一样：新的在前。
        const found = (q ? items.filter((i) => i.text.includes(q)) : items)
          .slice()
          .sort((a, b) => b.id - a.id);
        const page = found.slice(offset, offset + limit);
        return Response.json({
          items: page,
          total: found.length,
          has_more: offset + page.length < found.length,
        });
      }
      const removed = url.pathname.match(/^\/notebook\/(\d+)$/);
      if (method === "PATCH" && removed) {
        if (failNote) return new Response("{}", { status: 503 });
        const target = items.find((entry) => entry.id === Number(removed[1]));
        if (target) target.note = body.note;
      }
      if (method === "DELETE" && removed) {
        items = items.filter((entry) => entry.id !== Number(removed[1]));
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

const handlers = { onCompare: vi.fn(), onAsk: vi.fn(), onQuiz: vi.fn(), onOpenSource: vi.fn() };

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
/** 等到某个条件成立：整个套件并行跑时，渲染和取数会慢一些。 */
async function until(check: () => boolean, tries = 100) {
  for (let left = tries; left > 0 && !check(); left -= 1) await flush();
}
const typeInto = (input: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  calls = [];
  failNote = false;
  failNextPage = false;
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
  vi.restoreAllMocks();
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

    expect(calls[calls.length - 1]?.url).toBe("/notebook?q=%E6%91%98%E5%BD%952&limit=50");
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

  it("断网后保留本次备注，重试保存后解除提示", async () => {
    await mount();
    failNote = true;
    act(() => byLabel("编辑备注：摘录1")?.click());
    const input = byLabel("备注：摘录1") as HTMLInputElement;
    typeInto(input, "保留思路");
    await act(async () => input.blur());
    await flush();
    expect(bodyText()).toContain("备注尚未保存");
    expect(bodyText()).toContain("保留思路");
    failNote = false;
    act(() => button("重试保存")?.click());
    await flush();
    expect(bodyText()).not.toContain("备注尚未保存");
    expect(items[0].note).toBe("保留思路");
  });

  it("删除和清空都要确认", async () => {
    await mount();
    act(() => byLabel("删除收藏：摘录1")?.click());
    await flush();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    confirm();
    await flush();
    expect(calls).toContainEqual({ method: "DELETE", url: "/notebook/1", body: undefined });

    act(() => byLabel("笔记本更多操作")?.click());
    await flush();
    act(() => document.querySelector<HTMLElement>(".ant-dropdown-menu-item")?.click());
    await flush();
    expect(calls.some((c) => c.url === "/notebook")).toBe(false);
    act(() => document.querySelector<HTMLElement>(".ant-modal-confirm .ant-btn-primary")?.click());
    await flush();
    expect(calls).toContainEqual({ method: "DELETE", url: "/notebook", body: undefined });
  });

  it("问问 AI 和考我这个把摘录文字交出去", async () => {
    await mount();
    act(() => button("问问AI")?.click());
    act(() => button("考我这个")?.click());
    // 新的在前，第一个按钮对应最新那条。
    expect(handlers.onAsk).toHaveBeenCalledWith("摘录2");
    expect(handlers.onQuiz).toHaveBeenCalledWith("摘录2", items[1].source);
  });

  it("文件摘录显示页码，保留回到本机原页的入口", async () => {
    const source = { conversation_id: "file:abc", message_id: "page:4", title: "讲义.pdf" };
    items = [item(1, { source })];
    await mount();
    expect(bodyText()).toContain("第 4 页");
    act(() => document.querySelector<HTMLButtonElement>(".bookmark-source")?.click());
    expect(handlers.onOpenSource).toHaveBeenCalledWith(source);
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

describe("NotebookPanel 的分页", () => {
  /** 55 条：第一页 50 条，翻一次就到底；条数少一些，渲染快。 */
  const many = () => Array.from({ length: 55 }, (_, index) => item(index + 1));
  const bookmarks = () => document.querySelectorAll(".bookmark").length;
  const firstPage = () => until(() => bookmarks() === 50);

  it("打开时只取第一页，并写清总数", { timeout: 20000 }, async () => {
    items = many();
    await mount();
    await firstPage();

    expect(calls[0].url).toBe("/notebook?limit=50");
    expect(bookmarks()).toBe(50);
    expect(bodyText()).toContain("共 55 条，已显示 50 条");
  });

  it("「加载更多」取下一页接在后面", { timeout: 20000 }, async () => {
    items = many();
    await mount();
    await firstPage();

    act(() => button("加载更多")?.click());
    await until(() => bookmarks() === 55);

    expect(calls.some((c) => c.url === "/notebook?limit=50&offset=50")).toBe(true);
    expect(bookmarks()).toBe(55);
    // 取完了就不再显示按钮。
    expect(button("加载更多")).toBeUndefined();
    expect(bodyText()).toContain("共 55 条");
    expect(bodyText()).not.toContain("已显示");
  });

  it("换搜索词从头取，不是接着往下翻", { timeout: 20000 }, async () => {
    items = many();
    await mount();
    await firstPage();
    act(() => button("加载更多")?.click());
    await until(() => bookmarks() === 55);

    typeInto(byLabel("搜索笔记本") as HTMLInputElement, "摘录5");
    await flush(400);
    await until(() => bookmarks() === 7);

    // 匹配的是 5、50–55，共 7 条；从第一页开始，不带 offset。
    expect(
      calls.some((c) => c.url === "/notebook?q=%E6%91%98%E5%BD%955&limit=50"),
    ).toBe(true);
    expect(calls.some((c) => c.url.includes("q=%E6%91%98%E5%BD%955") && c.url.includes("offset="))).toBe(
      false,
    );
    expect(bookmarks()).toBe(7);
    expect(bodyText()).toContain("共 7 条");
  });

  it("加载更多失败时不清空列表，再点一次能重试", { timeout: 20000 }, async () => {
    items = many();
    await mount();
    await firstPage();
    failNextPage = true;

    act(() => button("加载更多")?.click());
    await until(() => bodyText().includes("加载更多失败"));

    expect(bodyText()).toContain("加载更多失败");
    expect(bookmarks()).toBe(50);

    act(() => button("加载更多")?.click());
    await until(() => bookmarks() === 55);

    expect(bookmarks()).toBe(55);
    expect(bodyText()).not.toContain("加载更多失败");
  });

  it("导出读取未加载的后续页，取消保存后允许再试", { timeout: 20000 }, async () => {
    items = many();
    const save = vi.spyOn(files, "saveFile").mockResolvedValue({ status: "cancelled" });
    await mount();
    await firstPage();
    act(() => button("导出55条")?.click());
    await until(() => save.mock.calls.length > 0);
    expect(save).toHaveBeenCalledTimes(1);
    expect(await save.mock.calls[0][0].text()).toContain("## 55 ·");
    expect(bookmarks()).toBe(50);
    expect(button("导出55条")?.hasAttribute("disabled")).toBe(false);
  });

  it("跨搜索选择两段材料，学生确认预览才打开输入框", async () => {
    await mount();
    act(() => button("AI辨析")?.click());
    act(() => byLabel("选择摘录：摘录2")?.click());
    typeInto(byLabel("搜索笔记本") as HTMLInputElement, "摘录1");
    await flush(400);
    act(() => byLabel("选择摘录：摘录1")?.click());
    expect(handlers.onCompare).not.toHaveBeenCalled();
    act(() => button("预览提问·2/3")?.click());
    expect(handlers.onCompare).toHaveBeenCalledWith(expect.stringContaining("材料 2\n> 摘录1"));
    expect(handlers.onCompare.mock.calls[0][0]).toContain("材料 1\n> 摘录2");
    expect(handlers.onCompare.mock.calls[0][0]).not.toContain("要背");
  });

  it("删除后保留已经加载的第二页，列表和总数一致", { timeout: 20000 }, async () => {
    items = many();
    await mount();
    await firstPage();
    act(() => button("加载更多")?.click());
    await until(() => bookmarks() === 55);

    act(() => byLabel("删除收藏：摘录30")?.click());
    await until(() => document.querySelector(".ant-popconfirm") !== null);
    confirm();
    await until(() => bodyText().includes("共 54 条"));

    expect(bookmarks()).toBe(54);
    expect(byLabel("编辑备注：摘录1")).not.toBeNull();
  });
});
