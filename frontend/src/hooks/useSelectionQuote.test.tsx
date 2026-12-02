// @vitest-environment happy-dom
import { act, useEffect, useRef } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type PendingSelection, useSelectionQuote } from "./useSelectionQuote";

const touchMode = vi.hoisted(() => ({ value: false }));
vi.mock("../lib/platform", () => ({ isTouchDevice: () => touchMode.value }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const latest = {} as { pending?: PendingSelection; dismiss: () => void };

function Probe({ touch }: { touch?: "native" | "block" }) {
  const ref = useRef<HTMLDivElement>(null);
  const result = useSelectionQuote(ref, { touch });
  useEffect(() => {
    Object.assign(latest, result);
  });
  return (
    <div>
      <div ref={ref}>
        <div className="answer" data-message-id="m1">
          <p id="inside">泰勒公式把函数展开成多项式</p>
        </div>
      </div>
      <p id="outside">侧栏里的文字</p>
    </div>
  );
}

let host: HTMLElement;
let root: Root;

function select(id: string) {
  const range = document.createRange();
  range.selectNodeContents(document.getElementById(id)!);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
}

/** 选区变了浏览器就会发 selectionchange；操作条要等防抖结束才出现。 */
async function changeSelection() {
  await act(async () => {
    document.dispatchEvent(new Event("selectionchange"));
    await vi.advanceTimersByTimeAsync(150);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  touchMode.value = false;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<Probe />));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  window.getSelection()?.removeAllRanges();
  vi.useRealTimers();
});

describe("useSelectionQuote", () => {
  it("在容器里选中文字：停一会儿后给出引用文字和所属消息", async () => {
    select("inside");
    await changeSelection();

    expect(latest.pending?.quote).toBe("泰勒公式把函数展开成多项式");
    expect(latest.pending?.messageId).toBe("m1");
  });

  it("连续的选区变化只在停下之后读一次", async () => {
    const spy = vi.spyOn(window, "getSelection");
    select("inside");
    spy.mockClear();
    await act(async () => {
      for (let i = 0; i < 5; i++) {
        document.dispatchEvent(new Event("selectionchange"));
        await vi.advanceTimersByTimeAsync(30);
      }
      await vi.advanceTimersByTimeAsync(150);
    });

    expect(spy).toHaveBeenCalledTimes(1);
    expect(latest.pending?.quote).toBeTruthy();
  });

  it("容器外的选择不出操作条", async () => {
    select("outside");
    await changeSelection();
    expect(latest.pending).toBeUndefined();
  });

  it("选区取消后操作条收起", async () => {
    select("inside");
    await changeSelection();
    expect(latest.pending).toBeDefined();

    window.getSelection()?.removeAllRanges();
    await changeSelection();
    expect(latest.pending).toBeUndefined();
  });

  it("dismiss 收起操作条，同时清掉浏览器里的选区", async () => {
    select("inside");
    await changeSelection();

    act(() => latest.dismiss());

    expect(latest.pending).toBeUndefined();
    expect(window.getSelection()?.rangeCount).toBe(0);
  });

  it("触屏 block 模式：长按一段由我们自己选中，不产生系统选区", async () => {
    touchMode.value = true;
    act(() => root.render(<Probe touch="block" />));
    const paragraph = document.getElementById("inside")!;

    await act(async () => {
      paragraph.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 10 }));
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(latest.pending?.quote).toBe("泰勒公式把函数展开成多项式");
    expect(latest.pending?.messageId).toBe("m1");
    expect(paragraph.classList.contains("quote-selected")).toBe(true);
    expect(window.getSelection()?.rangeCount).toBe(0);
  });

  it("触屏 block 模式：长按后手指一动就当成滚动，不再选", async () => {
    touchMode.value = true;
    act(() => root.render(<Probe touch="block" />));
    const paragraph = document.getElementById("inside")!;

    await act(async () => {
      paragraph.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 10 }));
      window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 10, clientY: 40 }));
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(latest.pending).toBeUndefined();
    expect(paragraph.classList.contains("quote-selected")).toBe(false);
  });

  it("触屏 block 模式：点空白处不选附近的文字，dismiss 清掉高亮", async () => {
    touchMode.value = true;
    act(() => root.render(<Probe touch="block" />));
    const paragraph = document.getElementById("inside")!;

    // 点在段落的容器上（不是段落本身）：不应选中。
    await act(async () => {
      paragraph.parentElement!.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 10 }),
      );
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(latest.pending).toBeUndefined();

    await act(async () => {
      paragraph.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 10 }));
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(latest.pending).toBeDefined();
    act(() => latest.dismiss());
    expect(paragraph.classList.contains("quote-selected")).toBe(false);
  });

  it("触屏上松手后清掉原生选区（iOS 菜单跟着消失），操作条仍可用", async () => {
    touchMode.value = true;
    select("inside");
    await changeSelection();
    expect(latest.pending?.quote).toBeTruthy();

    await act(async () => {
      document.dispatchEvent(new Event("touchend"));
    });
    expect(window.getSelection()?.rangeCount).toBe(0);
    expect(latest.pending?.quote).toBe("泰勒公式把函数展开成多项式");

    // 清掉选区本身也会触发 selectionchange：保护期内不能把操作条收掉。
    await act(async () => {
      document.dispatchEvent(new Event("selectionchange"));
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(latest.pending).toBeTruthy();

    // 过了保护期，下一次选区变化（点了别处）正常收起。
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
      document.dispatchEvent(new Event("selectionchange"));
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(latest.pending).toBeUndefined();
  });
});
