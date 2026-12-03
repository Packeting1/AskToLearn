// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ToolCall } from "../lib/messages";
import { ActionSuggestionCard } from "./ActionSuggestionCard";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const SUGGESTION = {
  action: "open_plan",
  title: "把接下来两周的计划定下来",
  detail: "你刚做完一套卷，正好按这次的弱项排一下每天做什么。",
};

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
});

function call(state: string, input: unknown, output?: unknown): ToolCall {
  return { key: "p1", name: "propose_action", state, input, output };
}

function render(tool: ToolCall, decide: (output: { accepted: boolean }) => boolean = () => true) {
  const onDecide = vi.fn(decide);
  act(() => root.render(<ActionSuggestionCard tool={tool} onDecide={onDecide} />));
  return onDecide;
}

const button = (label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.replace(/\s/g, "") === label);

describe("ActionSuggestionCard", () => {
  it("显示标题和说明，点「好」交回接受并让界面过去", () => {
    const onDecide = render(call("input-available", SUGGESTION));

    expect(host.querySelector(".action-title")?.textContent).toBe(SUGGESTION.title);
    expect(host.querySelector(".action-detail")?.textContent).toBe(SUGGESTION.detail);

    act(() => button("好，带我去")?.click());
    expect(onDecide).toHaveBeenCalledExactlyOnceWith({ accepted: true });
    expect(host.textContent).toContain("已打开学习计划");
  });

  it("点「不用了」只回填忽略，不再碰界面", () => {
    const onDecide = render(call("input-available", SUGGESTION));

    act(() => button("不用了")?.click());
    expect(onDecide).toHaveBeenCalledExactlyOnceWith({ accepted: false });
    expect(host.textContent).toContain("已忽略这条建议");
  });

  it("点快了也只执行一次", () => {
    const onDecide = render(call("input-available", SUGGESTION));
    const go = button("好，带我去");
    act(() => {
      go?.click();
      go?.click();
    });
    expect(onDecide).toHaveBeenCalledTimes(1);
  });

  it("功能不可用时说一句，不假装已经过去", () => {
    render(call("input-available", SUGGESTION), () => false);
    act(() => button("好，带我去")?.click());
    expect(host.textContent).toContain("这个功能现在不可用");
  });

  it("重开历史会话：已经接受过就只显示一行记录，不再弹按钮", () => {
    render(call("output-available", SUGGESTION, { accepted: true }));
    expect(host.querySelectorAll("button")).toHaveLength(0);
    expect(host.textContent).toContain("已打开学习计划");
  });

  it("重开历史会话：忽略过显示已忽略", () => {
    render(call("output-available", SUGGESTION, { accepted: false }));
    expect(host.textContent).toContain("已忽略这条建议");
  });

  it("入参还在流式时显示正在整理，不画按钮", () => {
    render(call("input-streaming", { action: "open_plan" }));
    expect(host.textContent).toContain("正在整理建议");
    expect(host.querySelectorAll("button")).toHaveLength(0);
  });

  it("写入类建议换成明确的按钮文案，接受后说清楚写到哪", () => {
    render(
      call("input-available", {
        action: "add_review_concept",
        title: "把「极限」加入今天复习",
        detail: "这道题错在极限，今天先过一遍。",
        concept: "极限",
      }),
    );
    act(() => button("好，加入复习")?.click());
    expect(host.textContent).toContain("已加入复习");
  });

  it("收藏建议用「好，收藏」", () => {
    render(
      call("input-available", {
        action: "bookmark_answer",
        title: "把这段推导收进笔记本",
        detail: "下次复习直接看这一段。",
        text: "一段推导",
      }),
    );
    act(() => button("好，收藏")?.click());
    expect(host.textContent).toContain("已收藏到笔记本");
  });

  it("入参不合法时说明这条建议无效", () => {
    render(call("input-available", { action: "rm -rf", title: "删库", detail: "跑路" }));
    expect(host.textContent).toContain("这条建议无效");
    expect(host.querySelectorAll("button")).toHaveLength(0);
  });
});
