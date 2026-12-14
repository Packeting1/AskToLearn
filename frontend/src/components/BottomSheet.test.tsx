// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BottomSheet } from "./BottomSheet";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

async function render(onClose: () => void) {
  await act(async () => {
    root.render(
      <AntApp>
        <BottomSheet open onClose={onClose} title="全部题号">
          <button type="button">第 1 题</button>
        </BottomSheet>
      </AntApp>,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const header = document.querySelector<HTMLElement>(".bottom-sheet .ant-drawer-header");
  expect(header).not.toBeNull();
  return header as HTMLElement;
}

const pointer = (type: string, init: PointerEventInit) =>
  new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: "touch", ...init });

function drag(header: HTMLElement, from: number, to: number) {
  act(() => {
    header.dispatchEvent(pointer("pointerdown", { clientX: 20, clientY: from }));
    header.dispatchEvent(pointer("pointermove", { clientX: 20, clientY: to }));
    header.dispatchEvent(pointer("pointerup", { clientX: 20, clientY: to }));
  });
}

describe("BottomSheet 的下拉收起", () => {
  it("标题栏往下拖过阈值才关；拖的距离跟着 transform 走", async () => {
    const onClose = vi.fn();
    const header = await render(onClose);
    const wrapper = document.querySelector<HTMLElement>(".bottom-sheet-root .ant-drawer-content-wrapper");
    expect(wrapper).not.toBeNull();
    vi.useFakeTimers();

    act(() => {
      header.dispatchEvent(pointer("pointerdown", { clientX: 20, clientY: 10 }));
      header.dispatchEvent(pointer("pointermove", { clientX: 20, clientY: 110 }));
    });
    expect(wrapper?.style.transform).toBe("translateY(100px)");

    act(() => header.dispatchEvent(pointer("pointerup", { clientX: 20, clientY: 110 })));
    expect(wrapper?.style.transform).toBe("translateY(0)");
    act(() => vi.advanceTimersByTime(300));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("拖得够远就滑出去并关闭", async () => {
    const onClose = vi.fn();
    const header = await render(onClose);
    vi.useFakeTimers();

    drag(header, 10, 10 + window.innerHeight * 0.35);
    act(() => vi.advanceTimersByTime(300));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("标题栏上的按钮不启动拖拽", async () => {
    const onClose = vi.fn();
    const header = await render(onClose);
    const done = [...header.querySelectorAll("button")].find((button) => button.textContent === "完成");
    expect(done).toBeTruthy();
    vi.useFakeTimers();

    act(() => {
      done?.dispatchEvent(pointer("pointerdown", { clientX: 20, clientY: 10 }));
      header.dispatchEvent(pointer("pointermove", { clientX: 20, clientY: 260 }));
      header.dispatchEvent(pointer("pointerup", { clientX: 20, clientY: 260 }));
    });
    act(() => vi.advanceTimersByTime(300));
    expect(onClose).not.toHaveBeenCalled();
  });
});
