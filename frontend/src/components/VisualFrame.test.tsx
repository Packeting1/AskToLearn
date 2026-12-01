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
