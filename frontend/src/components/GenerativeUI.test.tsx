// @vitest-environment happy-dom
import type { ReactElement } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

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
  it("渲染 openui-lang，按钮把话当作学生的下一条提问", async () => {
    const onAsk = vi.fn();
    const code = [
      "root = Stack([t, b])",
      't = TextContent("洛必达法则")',
      'b = Button("再举个例子", @ToAssistant("再举一个同阶无穷小的例子"))',
    ].join("\n");
    const view = await mount(
      <GenerativeActionsProvider onAsk={onAsk}>
        <GenerativeUI code={code} streaming={false} />
      </GenerativeActionsProvider>,
    );

    await vi.waitFor(() => expect(view.textContent).toContain("洛必达法则"), LOAD);
    const button = [...view.querySelectorAll("button")].find((item) => item.textContent === "再举个例子");
    await act(async () => button?.click());

    expect(onAsk).toHaveBeenCalledWith("再举一个同阶无穷小的例子");
  });

  it("滑块和曲线（@Range / @Each / 绑定变量）能一起画出来", async () => {
    const code = [
      "root = Stack([amp, chart])",
      "$a = [2]",
      'amp = Slider("a", "continuous", 1, 3, 1, [2], "振幅", null, $a)',
      'chart = LineChart(labels, [Series("y", ys)], "natural")',
      "xs = @Range(0, 2, 1)",
      'labels = @Each(xs, "x", "" + x)',
      'ys = @Each(xs, "x", $a[0] * x)',
    ].join("\n");
    const view = await mount(<GenerativeUI code={code} streaming={false} />);

    await vi.waitFor(() => expect(view.textContent).toContain("振幅"), LOAD);
    expect(view.querySelector('[role="slider"]')).not.toBeNull();
    expect(view.querySelector(".recharts-wrapper, svg")).not.toBeNull();
  });

  it("公式写成 $$…$$、反斜杠写两次，TextContent / Callout / Steps 里都渲染", async () => {
    const code = [
      "root = Stack([t, c, s])",
      't = TextContent("$$x^2$$")',
      'c = Callout("info", "提醒", "正文 $$\\\\frac{1}{2}$$")',
      's = Steps([StepsItem("一", "$$\\\\tan x$$")])',
    ].join("\n");
    const view = await mount(<GenerativeUI code={code} streaming={false} />);

    await vi.waitFor(() => expect(view.querySelectorAll(".katex")).toHaveLength(3), LOAD);
    const sources = [...view.querySelectorAll("annotation")].map((item) => item.textContent);
    expect(sources).toEqual(["x^2", "\\frac{1}{2}", "\\tan x"]);
  });

  it("写完仍画不出来（根没有）时把代码摆出来，不留空白", async () => {
    const code = 'title = TextContent("没有 root")';
    const view = await mount(<GenerativeUI code={code} streaming={false} />);

    await vi.waitFor(() => expect(view.querySelector("pre.code-plain")?.textContent).toBe(code), LOAD);
  });

  it("还在流式、根没写到时显示「正在生成界面」，不显示半截代码", async () => {
    const view = await mount(<GenerativeUI code={'title = TextContent("先写了别的")'} streaming />);

    await vi.waitFor(() => expect(view.textContent).toContain("正在生成界面"), LOAD);
    expect(view.querySelector("pre")).toBeNull();
  });
});
