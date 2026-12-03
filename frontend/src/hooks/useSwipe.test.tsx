// @vitest-environment happy-dom
import { act, useRef } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type SwipeOptions, useSwipe } from "./useSwipe";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

function Surface(props: SwipeOptions) {
  const ref = useRef<HTMLDivElement>(null);
  useSwipe(ref, props);
  return (
    <div ref={ref} id="surface">
      <p id="text">正文</p>
      <textarea id="area" />
      <button id="option" type="button">
        A
      </button>
    </div>
  );
}

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function fire(target: EventTarget, type: string, x: number, y: number, time: number, init: PointerEventInit = {}) {
  const event = new PointerEvent(type, {
    pointerType: "touch",
    pointerId: 1,
    clientX: x,
    clientY: y,
    bubbles: true,
    ...init,
  });
  Object.defineProperty(event, "timeStamp", { value: time });
  act(() => {
    target.dispatchEvent(event);
  });
}

function swipe(selector: string, dx: number, dy = 0, duration = 200) {
  const target = document.querySelector(selector)!;
  fire(target, "pointerdown", 200, 200, 0);
  fire(window, "pointermove", 200 + dx / 2, 200 + dy / 2, duration / 2);
  fire(window, "pointerup", 200 + dx, 200 + dy, duration);
}

const render = (props: Partial<SwipeOptions> = {}, onSwipe = vi.fn()) => {
  act(() => root.render(<Surface onSwipe={onSwipe} {...props} />));
  return onSwipe;
};

const settleTimers = () => act(() => vi.advanceTimersByTime(200));

describe("useSwipe", () => {
  it("向左划回调 left，离场动画走完才回调", () => {
    const onSwipe = render();
    swipe("#text", -90);
    expect(onSwipe).not.toHaveBeenCalled();
    expect(document.querySelector("#surface")?.hasAttribute("data-swipe-settle")).toBe(true);
    settleTimers();
    expect(onSwipe).toHaveBeenCalledWith("left");
    expect(document.querySelector("#surface")?.hasAttribute("data-swiping")).toBe(false);
  });

  it("向右划回调 right", () => {
    const onSwipe = render();
    swipe("#text", 90);
    settleTimers();
    expect(onSwipe).toHaveBeenCalledWith("right");
  });

  it("纵向滚动和斜划不触发", () => {
    const onSwipe = render();
    swipe("#text", -10, 120);
    swipe("#text", -80, 70);
    settleTimers();
    expect(onSwipe).not.toHaveBeenCalled();
  });

  it("起点在输入框里、或 ignore 说不要时不触发", () => {
    const onSwipe = render({ ignore: (target) => target instanceof Element && target.id === "option" });
    swipe("#area", -90);
    swipe("#option", -90);
    settleTimers();
    expect(onSwipe).not.toHaveBeenCalled();
  });

  it("enabled 为 false 时不触发", () => {
    const onSwipe = render({ enabled: false });
    swipe("#text", -90);
    settleTimers();
    expect(onSwipe).not.toHaveBeenCalled();
  });

  it("这个方向翻不动就不触发、也不跟手", () => {
    const onSwipe = render({ canSwipe: (side) => side === "left" });
    swipe("#text", 90);
    settleTimers();
    expect(onSwipe).not.toHaveBeenCalled();
    expect(document.querySelector("#surface")?.hasAttribute("data-swiping")).toBe(false);
  });

  it("两根手指不算", () => {
    const onSwipe = render();
    const target = document.querySelector("#text")!;
    fire(target, "pointerdown", 200, 200, 0);
    fire(target, "pointerdown", 260, 200, 10, { pointerId: 2 });
    fire(window, "pointermove", 120, 200, 100);
    fire(window, "pointerup", 120, 200, 200);
    settleTimers();
    expect(onSwipe).not.toHaveBeenCalled();
  });

  it("没划够就弹回，不回调", () => {
    const onSwipe = render();
    swipe("#text", -30, 0, 300);
    settleTimers();
    expect(onSwipe).not.toHaveBeenCalled();
    expect(document.querySelector("#surface")?.hasAttribute("data-swiping")).toBe(false);
  });

  it("鼠标不触发（桌面上拖选文字）", () => {
    const onSwipe = render();
    const target = document.querySelector("#text")!;
    fire(target, "pointerdown", 200, 200, 0, { pointerType: "mouse" });
    fire(window, "pointerup", 100, 200, 100, { pointerType: "mouse" });
    settleTimers();
    expect(onSwipe).not.toHaveBeenCalled();
  });

  it("划完的那一下不让落点的按钮收到 click", () => {
    render();
    const click = vi.fn();
    const option = document.querySelector<HTMLButtonElement>("#option")!;
    option.addEventListener("click", click);
    swipe("#option", -90);
    act(() => option.click());
    expect(click).not.toHaveBeenCalled();
    settleTimers();
    act(() => vi.advanceTimersByTime(500));
    act(() => option.click());
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("减弱动态效果时不做离场动画，立刻回调", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce"), addEventListener() {}, removeEventListener() {} }));
    const onSwipe = render();
    swipe("#text", -90);
    expect(onSwipe).toHaveBeenCalledWith("left");
    vi.unstubAllGlobals();
  });

  it("元素被换掉（按 key 重挂）后手势跟着换", () => {
    const onSwipe = vi.fn();
    function Keyed({ id }: { id: string }) {
      const ref = useRef<HTMLDivElement>(null);
      useSwipe(ref, { onSwipe });
      return (
        <div key={id} ref={ref} id="surface">
          <p id="text">{id}</p>
        </div>
      );
    }
    act(() => root.render(<Keyed id="a" />));
    act(() => root.render(<Keyed id="b" />));
    swipe("#text", -90);
    settleTimers();
    expect(onSwipe).toHaveBeenCalledTimes(1);
  });

  it("元素上设了 touch-action: pan-y，卸载后还原", () => {
    render();
    expect(document.querySelector<HTMLElement>("#surface")?.style.touchAction).toBe("pan-y");
  });

  it("跟手帧直接写 transform / opacity，不再写会继承的 CSS 变量", () => {
    render();
    const surface = document.querySelector<HTMLElement>("#surface")!;
    fire(document.querySelector("#text")!, "pointerdown", 200, 200, 0);
    fire(window, "pointermove", 100, 200, 100);
    act(() => vi.advanceTimersByTime(20));

    expect(surface.style.transform).toContain("translate3d(-");
    expect(Number(surface.style.opacity)).toBeGreaterThan(0);
    expect(Number(surface.style.opacity)).toBeLessThan(1);
    expect(surface.style.getPropertyValue("--swipe-x")).toBe("");
    expect(surface.style.getPropertyValue("--swipe-o")).toBe("");
  });

  it("结束后恢复元素原有的内联 transform / opacity", () => {
    render();
    const surface = document.querySelector<HTMLElement>("#surface")!;
    surface.style.transform = "translateX(6px)";
    surface.style.opacity = "0.9";
    swipe("#text", -90);
    // settle 帧也直接写 transform / opacity：向左滑出 40px 并淡出。
    expect(surface.style.transform).toBe("translate3d(-40px, 0, 0)");
    expect(surface.style.opacity).toBe("0");
    settleTimers();

    expect(surface.style.transform).toBe("translateX(6px)");
    expect(surface.style.opacity).toBe("0.9");
  });
});
