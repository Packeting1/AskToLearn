// @vitest-environment happy-dom
import { ConfigProvider } from "antd";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DarkModeContext } from "../hooks/useDarkMode";
import { MAX_VISUAL_BYTES, VISUAL_CHANNEL } from "../lib/visualDoc";
import { VisualFrame } from "./VisualFrame";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;

function render(props: Partial<Parameters<typeof VisualFrame>[0]> = {}, dark = false) {
  act(() =>
    root.render(
      // happy-dom 不会结束 CSS 动画，antd 要等动画结束才卸载弹窗，所以测试里关掉动效。
      <ConfigProvider theme={{ token: { motion: false } }}>
        <DarkModeContext.Provider value={dark}>
          <VisualFrame title="抛物线" html="<p>x</p>" height={320} {...props} />
        </DarkModeContext.Provider>
      </ConfigProvider>,
    ),
  );
}

const frames = () => [...document.querySelectorAll<HTMLIFrameElement>("iframe")];
const text = () => document.body.textContent ?? "";

function button(label: string) {
  return [...document.querySelectorAll("button")].find(
    (b) => b.textContent?.replace(/\s/g, "") === label,
  );
}

function click(element: Element | undefined) {
  act(() => element?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

const stageEl = () => document.querySelector<HTMLElement>(".visual-stage");
const contentEl = () => document.querySelector<HTMLElement>(".visual-content");
const gestureEl = () => document.querySelector<HTMLElement>(".visual-gesture");
const transform = () => contentEl()?.style.transform ?? "";

/** 工具栏里只有图标的按钮按 aria-label 找。 */
function aria(label: string) {
  return document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ?? undefined;
}

/** happy-dom 的 getBoundingClientRect 一律是 0，缩放 / 平移要自己给一个尺寸。 */
function sizeOf(el: Element | null, width = 600, height = 320) {
  if (!el) return;
  const rect = {
    left: 0,
    top: 0,
    width,
    height,
    right: width,
    bottom: height,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect;
  Object.defineProperty(el, "getBoundingClientRect", { configurable: true, value: () => rect });
}

/** 量一次容器：组件自己监听窗口 resize。 */
function measure(width = 600, height = 320) {
  sizeOf(stageEl(), width, height);
  act(() => void window.dispatchEvent(new Event("resize")));
}

function pointer(
  el: Element | null,
  type: string,
  pointerId: number,
  clientX: number,
  clientY: number,
) {
  act(() => {
    el?.dispatchEvent(
      new PointerEvent(type, {
        pointerId,
        pointerType: "touch",
        clientX,
        clientY,
        buttons: 1,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
}

function post(frame: HTMLIFrameElement, data: unknown, source: unknown = frame.contentWindow) {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { data, source: source as MessageEventSource }));
  });
}

const ready = { channel: VISUAL_CHANNEL, kind: "ready" };

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("VisualFrame", () => {
  it("沙箱属性恰好是 allow-scripts，srcdoc 以 CSP 开头", () => {
    render();
    const [frame] = frames();
    expect(frames()).toHaveLength(1);
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("srcdoc")).toMatch(/^<!doctype html><html><head><meta http-equiv="Content-Security-Policy"/);
    expect(text()).toContain("抛物线");
  });

  it("高度夹在 200 到 600", () => {
    render({ height: 50 });
    expect(frames()[0].style.height).toBe("200px");
    render({ height: 5000 });
    expect(frames()[0].style.height).toBe("600px");
  });

  it("空内容和超过 20KB 都不创建 iframe", () => {
    render({ html: "  " });
    expect(frames()).toHaveLength(0);
    expect(text()).toContain("图形内容无效");
    expect(button("放大")).toBeUndefined();

    render({ html: "a".repeat(MAX_VISUAL_BYTES + 1) });
    expect(frames()).toHaveLength(0);
    expect(text()).toContain("图形内容无效");
  });

  it("按当前主题拼 srcdoc", () => {
    render({}, true);
    expect(frames()[0].getAttribute("srcdoc")).toContain("color-scheme: dark;");
  });

  it("3 秒内没有心跳就显示没能加载，重试会换一个新的 iframe", () => {
    render();
    const first = frames()[0];
    act(() => void vi.advanceTimersByTime(2999));
    expect(text()).not.toContain("图形没能加载");

    act(() => void vi.advanceTimersByTime(1));
    expect(text()).toContain("图形没能加载");
    expect(frames()).toHaveLength(0);

    click(button("重试"));
    expect(frames()).toHaveLength(1);
    expect(frames()[0]).not.toBe(first);
    expect(text()).not.toContain("图形没能加载");
  });

  it("收到心跳后不再超时", () => {
    render();
    post(frames()[0], ready);
    act(() => void vi.advanceTimersByTime(10_000));
    expect(text()).not.toContain("图形没能加载");
    expect(frames()).toHaveLength(1);
  });

  it("心跳到达前显示加载占位，到达后撤掉", () => {
    render();
    expect(text()).toContain("正在加载图形");
    post(frames()[0], ready);
    expect(text()).not.toContain("正在加载图形");
  });

  it("收到错误就显示没能加载，正文照旧", () => {
    render();
    post(frames()[0], ready);
    post(frames()[0], { channel: VISUAL_CHANNEL, kind: "error", detail: "boom" });
    expect(text()).toContain("图形没能加载");
    expect(text()).toContain("抛物线");
  });

  it("只接受来自自己 iframe 的消息", () => {
    render();
    post(frames()[0], { channel: VISUAL_CHANNEL, kind: "error" }, window);
    post(frames()[0], { channel: VISUAL_CHANNEL, kind: "error" }, null);
    expect(frames()).toHaveLength(1);

    act(() => void vi.advanceTimersByTime(3000));
    expect(text()).toContain("图形没能加载");
  });

  it("换主题只发消息，不重建 iframe", () => {
    render();
    const frame = frames()[0];
    const send = vi.fn();
    Object.defineProperty(frame, "contentWindow", { value: { postMessage: send } });
    post(frame, ready);
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "theme", scheme: "light" }), "*");

    render({}, true);
    expect(frames()[0]).toBe(frame);
    expect(frame.getAttribute("srcdoc")).toContain("color-scheme: light;");
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "theme", scheme: "dark" }), "*");
  });

  it("html 变了才重建 iframe；同样的属性重新渲染不重建", () => {
    render();
    const first = frames()[0];
    render();
    expect(frames()[0]).toBe(first);

    render({ html: "<p>y</p>" });
    expect(frames()[0]).not.toBe(first);
  });

  it("放大：弹窗里再放一份沙箱，Esc 关闭，焦点回到按钮", () => {
    render();
    const zoom = button("放大") as HTMLButtonElement;
    click(zoom);
    expect(frames()).toHaveLength(2);
    expect(frames().every((f) => f.getAttribute("sandbox") === "allow-scripts")).toBe(true);
    expect(frames()[1].style.height).toBe("80vh");
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true });
    Object.defineProperty(esc, "keyCode", { value: 27 });
    act(() => void document.querySelector(".ant-modal-wrap")?.dispatchEvent(esc));
    act(() => void vi.advanceTimersByTime(1000));
    expect(frames()).toHaveLength(1);
    expect(document.activeElement).toBe(zoom);
  });
});

describe("VisualFrame 缩放", () => {
  it("默认是交互模式：没有手势层，iframe 自己收事件", () => {
    render();
    expect(gestureEl()).toBeNull();
    expect(frames()[0].style.pointerEvents).toBe("");

    const toggle = aria("切换到缩放模式");
    expect(toggle?.textContent).toBe("缩放");
    expect(toggle?.getAttribute("aria-pressed")).toBe("false");
    // 工具栏在 iframe 外面：交互模式下 + / − / 重置也能用。
    expect(aria("放大图形")).toBeDefined();
    expect(aria("缩小图形")?.hasAttribute("disabled")).toBe(true);
    expect(aria("重置缩放")?.hasAttribute("disabled")).toBe(true);
  });

  it("切到缩放模式后手势层接管，iframe 不再收事件；切回来恢复", () => {
    render();
    click(button("缩放"));
    expect(gestureEl()).not.toBeNull();
    expect(frames()[0].style.pointerEvents).toBe("none");
    expect(aria("切换到交互模式")?.getAttribute("aria-pressed")).toBe("true");

    click(button("交互"));
    expect(gestureEl()).toBeNull();
    expect(frames()[0].style.pointerEvents).toBe("");
  });

  it("+ / − / 重置只改 transform，夹在 1 到 4 倍", () => {
    render();
    measure();
    const zoomIn = aria("放大图形") as HTMLButtonElement;
    expect(transform()).toBe("translate3d(0px, 0px, 0) scale(1)");

    click(zoomIn);
    expect(transform()).toBe("translate3d(0px, 0px, 0) scale(1.5)");
    expect(text()).toContain("150%");
    // 1.5 的三次方是 3.375，再一次就封顶到 4 倍。
    click(zoomIn);
    click(zoomIn);
    click(zoomIn);
    expect(transform()).toBe("translate3d(0px, 0px, 0) scale(4)");
    expect(text()).toContain("400%");

    const zoomOut = aria("缩小图形") as HTMLButtonElement;
    for (let i = 0; i < 4; i += 1) click(zoomOut);
    expect(transform()).toBe("translate3d(0px, 0px, 0) scale(1)");
    expect(zoomOut.hasAttribute("disabled")).toBe(true);
  });

  it("重置回到 1 倍、居中", () => {
    render();
    measure();
    click(aria("放大图形"));
    click(aria("放大图形"));
    expect(transform()).toContain("scale(2.25)");

    click(aria("重置缩放"));
    expect(transform()).toBe("translate3d(0px, 0px, 0) scale(1)");
    expect(aria("重置缩放")?.hasAttribute("disabled")).toBe(true);
  });

  it("缩放模式下单指拖动平移；1 倍拖不动，拖出边界会被夹住", () => {
    render();
    click(button("缩放"));
    measure();
    const layer = gestureEl();
    sizeOf(layer);

    // 1 倍：内容正好填满，没有可挪的余量。
    pointer(layer, "pointerdown", 1, 300, 160);
    pointer(layer, "pointermove", 1, 380, 160);
    pointer(layer, "pointerup", 1, 380, 160);
    expect(transform()).toBe("translate3d(0px, 0px, 0) scale(1)");

    click(aria("放大图形"));
    pointer(layer, "pointerdown", 1, 300, 160);
    pointer(layer, "pointermove", 1, 340, 150);
    pointer(layer, "pointerup", 1, 340, 150);
    expect(transform()).toBe("translate3d(40px, -10px, 0) scale(1.5)");

    // 一路拖到框外：1.5 倍时最多挪出 (600 × 1.5 − 600) / 2 = 150。
    pointer(layer, "pointerdown", 1, 300, 160);
    pointer(layer, "pointermove", 1, 5000, 160);
    pointer(layer, "pointerup", 1, 5000, 160);
    expect(transform()).toBe("translate3d(150px, -10px, 0) scale(1.5)");
  });

  it("双指捏合按两指距离缩放，内容跟着中点走", () => {
    render();
    click(button("缩放"));
    measure();
    const layer = gestureEl();
    sizeOf(layer);

    pointer(layer, "pointerdown", 1, 250, 160);
    pointer(layer, "pointerdown", 2, 350, 160);
    // 距离 100 → 200：放大一倍；中点从 0 挪到 +50，内容跟着往右。
    pointer(layer, "pointermove", 2, 450, 160);
    expect(transform()).toBe("translate3d(50px, 0px, 0) scale(2)");

    pointer(layer, "pointerup", 1, 250, 160);
    pointer(layer, "pointerup", 2, 450, 160);
  });

  it("容器变窄后位移被夹回来，内容不会被拖丢", () => {
    render();
    click(button("缩放"));
    measure();
    const layer = gestureEl();
    sizeOf(layer);

    click(aria("放大图形"));
    click(aria("放大图形"));
    pointer(layer, "pointerdown", 1, 300, 160);
    pointer(layer, "pointermove", 1, 4000, 160);
    pointer(layer, "pointerup", 1, 4000, 160);
    expect(transform()).toBe("translate3d(375px, 0px, 0) scale(2.25)");

    // 容器从 600 缩到 300：余量减半，位移跟着收回来。
    measure(300, 320);
    expect(transform()).toBe("translate3d(187.5px, 0px, 0) scale(2.25)");
  });

  it("换了图形就重置缩放", () => {
    render();
    measure();
    click(aria("放大图形"));
    expect(transform()).toContain("scale(1.5)");

    render({ html: "<p>y</p>" });
    expect(transform()).toBe("translate3d(0px, 0px, 0) scale(1)");
  });

  it("双击放大到 2 倍，再双击复位", () => {
    render();
    click(button("缩放"));
    measure();
    const layer = gestureEl() as HTMLElement;
    sizeOf(layer);
    const doubleClick = () =>
      act(() =>
        void layer.dispatchEvent(
          new MouseEvent("dblclick", { bubbles: true, clientX: 300, clientY: 160 }),
        ),
      );

    doubleClick();
    expect(transform()).toBe("translate3d(0px, 0px, 0) scale(2)");
    doubleClick();
    expect(transform()).toBe("translate3d(0px, 0px, 0) scale(1)");
  });

  it("pointercancel / 指针丢失之后不再跟着手指走", () => {
    render();
    click(button("缩放"));
    measure();
    const layer = gestureEl();
    sizeOf(layer);
    click(aria("放大图形"));

    pointer(layer, "pointerdown", 1, 300, 160);
    pointer(layer, "pointercancel", 1, 300, 160);
    pointer(layer, "pointermove", 1, 400, 160);
    expect(transform()).toBe("translate3d(0px, 0px, 0) scale(1.5)");

    pointer(layer, "pointerdown", 2, 300, 160);
    act(() =>
      layer?.dispatchEvent(
        new PointerEvent("lostpointercapture", { pointerId: 2, pointerType: "touch", bubbles: true }),
      ),
    );
    pointer(layer, "pointermove", 2, 450, 160);
    expect(transform()).toBe("translate3d(0px, 0px, 0) scale(1.5)");
  });

  it("放大弹窗默认进缩放模式，卡片本身还是交互模式", () => {
    render();
    click(button("放大"));
    expect(frames()).toHaveLength(2);
    expect(document.querySelectorAll(".visual-gesture")).toHaveLength(1);
    expect(frames()[0].style.pointerEvents).toBe("");
    expect(frames()[1].style.pointerEvents).toBe("none");
  });
});
