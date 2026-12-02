// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { usePress } from "./usePress";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

let host: HTMLElement;
let root: Root;

function Pressed({ onPress, disabled }: { onPress: () => void; disabled?: boolean }) {
  const press = usePress();
  return (
    <button type="button" {...press(onPress, disabled)}>
      按
    </button>
  );
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function element(): HTMLButtonElement {
  return host.querySelector("button") as HTMLButtonElement;
}

function fire(type: string, init: PointerEventInit = {}) {
  act(() => {
    element().dispatchEvent(
      new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 2, pointerType: "pen", ...init }),
    );
  });
}

function click(detail: number) {
  act(() => {
    element().dispatchEvent(new MouseEvent("click", { bubbles: true, detail }));
  });
}

describe("usePress", () => {
  it("按下就抬起：执行一次，随后那次 click 不再执行", () => {
    const onPress = vi.fn();
    act(() => root.render(<Pressed onPress={onPress} />));
    fire("pointerdown");
    fire("pointerup");
    expect(onPress).toHaveBeenCalledTimes(1);
    click(1);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("键盘 Enter / 空格来的 click（detail 为 0）照常执行", () => {
    const onPress = vi.fn();
    act(() => root.render(<Pressed onPress={onPress} />));
    click(0);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("pointerup 被吞掉、只剩 click 时还是能用", () => {
    const onPress = vi.fn();
    act(() => root.render(<Pressed onPress={onPress} />));
    fire("pointerdown");
    // 有的环境只派发 click，不给 pointerup。
    click(1);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("没有在这一下按下（比如从别处拖过来松开）不执行", () => {
    const onPress = vi.fn();
    act(() => root.render(<Pressed onPress={onPress} />));
    fire("pointerup");
    expect(onPress).not.toHaveBeenCalled();
    fire("pointerup", { pointerId: 9 });
    expect(onPress).not.toHaveBeenCalled();
  });

  it("按下之后被 pointercancel 取消：不执行", () => {
    const onPress = vi.fn();
    act(() => root.render(<Pressed onPress={onPress} />));
    fire("pointerdown");
    fire("pointercancel");
    fire("pointerup");
    expect(onPress).not.toHaveBeenCalled();
  });

  it("手指在按钮外面松开不算点它", () => {
    const onPress = vi.fn();
    act(() => root.render(<Pressed onPress={onPress} />));
    element().getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 40,
        height: 40,
        right: 40,
        bottom: 40,
        x: 0,
        y: 0,
        toJSON() {},
      }) as DOMRect;
    fire("pointerdown", { clientX: 10, clientY: 10 });
    fire("pointerup", { clientX: 300, clientY: 300 });
    expect(onPress).not.toHaveBeenCalled();
    fire("pointerdown", { clientX: 10, clientY: 10 });
    fire("pointerup", { clientX: 20, clientY: 20 });
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("禁用时按下、抬起、click 都不执行", () => {
    const onPress = vi.fn();
    act(() => root.render(<Pressed onPress={onPress} disabled />));
    fire("pointerdown");
    fire("pointerup");
    click(0);
    expect(onPress).not.toHaveBeenCalled();
  });

  it("按下时挡掉默认行为，按钮不抢焦点", () => {
    const onPress = vi.fn();
    act(() => root.render(<Pressed onPress={onPress} />));
    let prevented = false;
    act(() => {
      const event = new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        pointerId: 2,
        pointerType: "pen",
      });
      element().dispatchEvent(event);
      prevented = event.defaultPrevented;
    });
    expect(prevented).toBe(true);
    // 鼠标不拦：桌面端照旧能拿到焦点。
    let mousePrevented = false;
    act(() => {
      const event = new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        pointerId: 7,
        pointerType: "mouse",
      });
      element().dispatchEvent(event);
      mousePrevented = event.defaultPrevented;
    });
    expect(mousePrevented).toBe(false);
  });
});
