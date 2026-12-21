// @vitest-environment happy-dom
import type { ReactElement } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ImageSourcesContext } from "../lib/openui/image";
import { GenerativeActionsProvider, GenerativeUI } from "./GenerativeUI";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const containers: HTMLElement[] = [];

afterEach(() => {
  containers.splice(0).forEach((container) => container.remove());
});

async function mount(element: ReactElement): Promise<HTMLElement> {
  const container = document.createElement("div");
  document.body.append(container);
  containers.push(container);
  await act(async () => {
    createRoot(container).render(element);
  });
  return container;
}

// 第一个用例要把组件库和样式的分块加载进来，慢。
const LOAD = { timeout: 15_000 };
vi.setConfig({ testTimeout: 20_000 });

describe("GenerativeUI", () => {
  it("\u6E32\u67D3 openui-lang\uFF0C\u6309\u94AE\u628A\u8BDD\u5F53\u4F5C\u5B66\u751F\u7684\u4E0B\u4E00\u6761\u63D0\u95EE", async () => {
    const onAsk = vi.fn();
    const code = [
      "root = Col([t, b])",
      't = Title("\u6D1B\u5FC5\u8FBE\u6CD5\u5219")',
      'b = Button("\u518D\u4E3E\u4E2A\u4F8B\u5B50", @ToAssistant("\u518D\u4E3E\u4E00\u4E2A\u540C\u9636\u65E0\u7A77\u5C0F\u7684\u4F8B\u5B50"))',
    ].join("\n");
    const view = await mount(
      <GenerativeActionsProvider onAsk={onAsk}>
        <GenerativeUI code={code} streaming={false} />
      </GenerativeActionsProvider>,
    );

    await vi.waitFor(() => expect(view.textContent).toContain("\u6D1B\u5FC5\u8FBE\u6CD5\u5219"), LOAD);
    const button = [...view.querySelectorAll("button")].find((item) => item.textContent === "\u518D\u4E3E\u4E2A\u4F8B\u5B50");
    await act(async () => button?.click());

    expect(onAsk).toHaveBeenCalledWith("\u518D\u4E3E\u4E00\u4E2A\u540C\u9636\u65E0\u7A77\u5C0F\u7684\u4F8B\u5B50");
  });

  it("\u6ED1\u5757\u7ED1\u5B9A\u53D8\u91CF\uFF1A\u62D6\u52A8\u540E\u6587\u5B57\u8DDF\u7740\u53D8\uFF0C\u66F2\u7EBF\uFF08@Range / @Each\uFF09\u4E5F\u753B\u5F97\u51FA\u6765", async () => {
    const code = [
      "root = Col([amp, now, chart])",
      "$a = 1",
      'amp = Slider($a, 1, 3, 1, "\u632F\u5E45")',
      'now = Text("a = " + $a)',
      'chart = Chart("line", rows, "x", ["y"])',
      'rows = @Each(@Range(0, 3, 1), "x", {x: x, y: $a * x})',
    ].join("\n");
    const view = await mount(<GenerativeUI code={code} streaming={false} />);

    await vi.waitFor(() => expect(view.textContent).toContain("a = 1"), LOAD);
    expect(view.querySelector('svg[role="img"]')).not.toBeNull();
    const slider = view.querySelector<HTMLInputElement>('input[type="range"]');
    expect(slider).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(slider, "3");
      slider?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await vi.waitFor(() => expect(view.textContent).toContain("a = 3"), LOAD);
  });

  it("\u516C\u5F0F\u5199\u5728 Math \u91CC\u3001\u53CD\u659C\u6760\u5199\u4E24\u6B21\uFF1B\u5757\u7EA7\u548C\u884C\u5185\u90FD\u6E32\u67D3", async () => {
    const code = [
      "root = Col([m, t])",
      'm = Math("x^2")',
      't = Text(["\u5DF2\u77E5 ", Math("\\\\frac{1}{2}", true), " \u8FDE\u7EED"])',
    ].join("\n");
    const view = await mount(<GenerativeUI code={code} streaming={false} />);

    await vi.waitFor(() => expect(view.querySelectorAll(".katex")).toHaveLength(2), LOAD);
    const sources = [...view.querySelectorAll("annotation")].map((item) => item.textContent);
    expect(sources).toEqual(["x^2", "\\frac{1}{2}"]);
  });

  it("HtmlView 只在 sandbox=allow-scripts 的 iframe 里跑：不给 allow-same-origin，拿不到本应用的令牌和存储", async () => {
    const code = ['root = Col([v])', 'v = HtmlView("<p>你好</p>", 120, "示例")'].join("\n");
    const view = await mount(<GenerativeUI code={code} streaming={false} />);

    await vi.waitFor(() => expect(view.querySelector("iframe")).not.toBeNull(), LOAD);
    const frame = view.querySelector("iframe");
    expect(frame?.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame?.getAttribute("srcdoc")).toContain("Content-Security-Policy");
    expect(frame?.getAttribute("srcdoc")).toContain("default-src 'none'");
    expect(frame?.getAttribute("referrerpolicy")).toBe("no-referrer");
  });

  it("Image 只画工具结果给过的地址：编造的、javascript: 的都不渲染（不发请求），加载时不带来源页", async () => {
    const code = [
      "root = Col([a, b, c])",
      'a = Image("https://img.example.com/b.png", "来源截图")',
      'b = Image("https://made-up.example.com/a.png", "编的地址")',
      'c = Image("javascript:alert(1)", "坏地址")',
    ].join("\n");
    const view = await mount(
      <ImageSourcesContext.Provider value={new Set(["https://img.example.com/b.png"])}>
        <GenerativeUI code={code} streaming={false} />
      </ImageSourcesContext.Provider>,
    );

    await vi.waitFor(() => expect(view.querySelector("img")).not.toBeNull(), LOAD);
    const images = [...view.querySelectorAll("img")];
    expect(images.map((item) => item.getAttribute("src"))).toEqual(["https://img.example.com/b.png"]);
    expect(images[0]?.getAttribute("referrerpolicy")).toBe("no-referrer");
  });

  it("没有工具结果（没套 Provider）时 Image 什么都不画", async () => {
    const code = ['root = Col([t, a])', 't = Title("没有来源")', 'a = Image("https://img.example.com/b.png", "截图")'].join("\n");
    const view = await mount(<GenerativeUI code={code} streaming={false} />);

    await vi.waitFor(() => expect(view.textContent).toContain("没有来源"), LOAD);
    expect(view.querySelector("img")).toBeNull();
  });
  it("写完仍画不出来（根没有）时把代码摆出来，不留空白", async () => {
    const code = 'title = Text("没有 root")';
    const view = await mount(<GenerativeUI code={code} streaming={false} />);

    await vi.waitFor(() => expect(view.querySelector("pre.code-plain")?.textContent).toBe(code), LOAD);
  });

  it("还在流式、根没写到时显示「正在生成界面」，不显示半截代码", async () => {
    const view = await mount(<GenerativeUI code={'title = Text("先写了别的")'} streaming />);

    await vi.waitFor(() => expect(view.textContent).toContain("正在生成界面"), LOAD);
    expect(view.querySelector("pre")).toBeNull();
  });
});
