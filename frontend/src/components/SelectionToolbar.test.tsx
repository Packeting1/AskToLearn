// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PendingSelection } from "../hooks/useSelectionQuote";
import { SelectionToolbar } from "./SelectionToolbar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const copyText = vi.hoisted(() => vi.fn());
vi.mock("../lib/clipboard", () => ({ copyText }));

const pending: PendingSelection = { quote: "中值定理", top: 120, left: 300, docked: false };

let host: HTMLElement;
let root: Root;

function render(props: Partial<Parameters<typeof SelectionToolbar>[0]> = {}) {
  act(() =>
    root.render(
      <AntApp>
        <SelectionToolbar pending={pending} dismiss={() => {}} {...props} />
      </AntApp>,
    ),
  );
}

function labels() {
  return [...host.querySelectorAll("button")].map((b) => b.textContent?.replace(/\s/g, ""));
}

function press(label: string) {
  const button = [...host.querySelectorAll("button")].find(
    (b) => b.textContent?.replace(/\s/g, "") === label,
  );
  act(() => button?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

beforeEach(() => {
  copyText.mockReset().mockResolvedValue(true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("SelectionToolbar", () => {
  it("只有复制，其余按钮由调用方决定", () => {
    render();
    expect(labels()).toEqual(["复制"]);

    render({ onRead: vi.fn(), onQuote: vi.fn(), onBranch: vi.fn() });
    expect(labels()).toEqual(["复制", "朗读", "引用", "子引用"]);

    render({ onBookmark: vi.fn() });
    expect(labels()).toEqual(["复制", "收藏"]);

    render({ onBranch: vi.fn(), branchLabel: "子会话" });
    expect(labels()).toEqual(["复制", "子会话"]);
  });

  it("朗读中把朗读按钮换成停止", () => {
    render({ onRead: vi.fn(), reading: true });
    expect(labels()).toEqual(["复制", "停止"]);
  });

  it("传 onAsk 时在复制后面多一颗「没懂」，不传就没有", () => {
    render();
    expect(labels()).toEqual(["复制"]);

    render({ onAsk: vi.fn() });
    expect(labels()).toEqual(["复制", "没懂"]);

    render({ onRead: vi.fn(), onAsk: vi.fn(), onQuote: vi.fn(), onBranch: vi.fn() });
    expect(labels()).toEqual(["复制", "没懂", "朗读", "引用", "子引用"]);
  });

  it("「没懂」先收起操作条，再把选中的文字交出去", () => {
    const calls: string[] = [];
    const dismiss = vi.fn(() => calls.push("dismiss"));
    const onAsk = vi.fn((text: string) => calls.push(`ask:${text}`));
    render({ dismiss, onAsk });

    const button = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.replace(/\s/g, "") === "没懂",
    );
    expect(button?.getAttribute("aria-label")).toBe("没懂，换个说法讲");

    press("没懂");

    expect(calls).toEqual(["dismiss", "ask:中值定理"]);
  });

  it("是带名称的工具条，朗读按钮用 aria-pressed 反映开关", () => {
    render({ onRead: vi.fn(), reading: true });
    const bar = host.querySelector(".selection-toolbar") as HTMLElement;
    expect(bar.getAttribute("role")).toBe("toolbar");
    expect(bar.getAttribute("aria-label")).toBe("选中的文字");

    const stop = [...host.querySelectorAll("button")].find(
      (button) => button.textContent?.replace(/\s/g, "") === "停止",
    );
    expect(stop?.getAttribute("aria-pressed")).toBe("true");
  });

  it("浮在选区上方，触屏上停靠在固定位置", () => {
    render();
    const bar = host.querySelector<HTMLElement>(".selection-toolbar")!;
    expect(bar.className).toBe("selection-toolbar");
    expect([bar.style.top, bar.style.left]).toEqual(["120px", "300px"]);

    render({ pending: { ...pending, docked: true } });
    const docked = host.querySelector<HTMLElement>(".selection-toolbar")!;
    expect(docked.className).toBe("selection-toolbar docked");
    expect(docked.style.top).toBe("");
  });

  it("按下工具条不抢走选区", () => {
    render();
    const bar = host.querySelector(".selection-toolbar")!;
    const down = new Event("pointerdown", { bubbles: true, cancelable: true });
    const mouse = new Event("mousedown", { bubbles: true, cancelable: true });
    bar.dispatchEvent(down);
    bar.dispatchEvent(mouse);
    expect(down.defaultPrevented).toBe(true);
    expect(mouse.defaultPrevented).toBe(true);
  });

  it("点操作：先收起操作条，再把选中的文字交给回调", () => {
    const calls: string[] = [];
    const dismiss = vi.fn(() => calls.push("dismiss"));
    const onQuote = vi.fn((text: string) => calls.push(`quote:${text}`));
    const onBranch = vi.fn((text: string) => calls.push(`branch:${text}`));
    render({ dismiss, onQuote, onBranch });

    press("引用");
    press("子引用");

    expect(calls).toEqual(["dismiss", "quote:中值定理", "dismiss", "branch:中值定理"]);
  });

  it("收藏先收起操作条，再把选中的文字交出去", () => {
    const dismiss = vi.fn();
    const onBookmark = vi.fn();
    render({ dismiss, onBookmark });

    press("收藏");

    expect(dismiss).toHaveBeenCalledOnce();
    expect(onBookmark).toHaveBeenCalledWith("中值定理");
  });

  it("复制把文字写进剪贴板，同样收起操作条，并提示结果", async () => {
    const dismiss = vi.fn();
    render({ dismiss });

    await act(async () => press("复制"));

    expect(dismiss).toHaveBeenCalledOnce();
    expect(copyText).toHaveBeenCalledWith("中值定理");
    expect(document.body.textContent).toContain("已复制");
  });

  it("剪贴板写不进去时提示失败", async () => {
    copyText.mockResolvedValue(false);
    render();

    await act(async () => press("复制"));

    expect(document.body.textContent).toContain("复制失败");
  });
});
