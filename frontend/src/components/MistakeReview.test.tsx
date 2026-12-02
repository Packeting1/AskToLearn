// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Mistake } from "../lib/mistakes";
import { MistakeReview } from "./MistakeReview";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const textMistake: Mistake = {
  id: "grade:a1",
  concept: "矛盾论",
  question: "结合材料，说明为什么……",
  options: [],
  answer: { text: "参考答案原文" },
  choice: { text: "我的作答文字" },
  explanation: "批改总结：缺结合材料。",
  at: "2026-12-02T00:00:00+00:00",
  resolved_at: null,
};

const choiceMistake: Mistake = {
  id: "call_1",
  concept: "极限",
  question: "求极限",
  options: ["0", "1"],
  answer: 1,
  choice: 0,
  explanation: "重要极限",
  at: "2026-12-02T00:00:00+00:00",
  resolved_at: null,
};

let calls: string[] = [];
let host: HTMLElement;
let root: Root;

beforeEach(() => {
  calls = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    calls.push(String(input));
    return Promise.resolve(
      Response.json({
        questions: [
          { id: "politics-2024-34", stem: "结合材料，说明为什么……" },
          { id: "politics-2024-35", stem: "另一道题" },
        ],
      }),
    );
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const button = (label: string) =>
  [...host.querySelectorAll("button")].find((item) => item.textContent?.replace(/\s+/g, "") === label);

async function render(mistakes: Mistake[], onRegrade = vi.fn(), onAsk = vi.fn()) {
  const change = vi.fn(async () => undefined);
  await act(async () => {
    root.render(
      <AntApp>
        <MistakeReview mistakes={mistakes} change={change} onAsk={onAsk} onRegrade={onRegrade} />
      </AntApp>,
    );
  });
  return { onRegrade, onAsk };
}

describe("错题本里的主观题", () => {
  it("按文本显示我的答案和参考答案，没有选项就不给再做一遍", async () => {
    await render([textMistake]);
    const text = host.textContent ?? "";
    expect(text).toContain("结合材料，说明为什么……");
    expect(text).toContain("我的答案");
    expect(text).toContain("我的作答文字");
    expect(text).toContain("参考答案");
    expect(text).toContain("参考答案原文");
    expect(text).toContain("缺结合材料");
    expect(button("再做一遍")).toBeUndefined();
    expect(button("再批一次")).toBeDefined();
    expect(host.querySelector(".quiz-options")).toBeNull();
  });

  it("再批一次先按题干找回题目，再把题号和作答交给外面打开批改页", async () => {
    const { onRegrade } = await render([textMistake]);
    await act(async () => button("再批一次")?.click());
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
    expect(calls[0]).toContain("/bank/questions?q=");
    expect(onRegrade).toHaveBeenCalledWith("politics-2024-34", "我的作答文字");
  });

  it("错题带题目 id 时不再按题干搜索，直接打开批改页", async () => {
    const { onRegrade } = await render([{ ...textMistake, question_id: "politics-2024-34" }]);
    await act(async () => button("再批一次")?.click());
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
    expect(calls).toHaveLength(0);
    expect(onRegrade).toHaveBeenCalledWith("politics-2024-34", "我的作答文字");
  });

  it("题库里找不到这道题时给一句说明，不调外面的入口", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(Response.json({ questions: [] })));
    const { onRegrade } = await render([textMistake]);
    await act(async () => button("再批一次")?.click());
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
    expect(onRegrade).not.toHaveBeenCalled();
    expect(host.textContent).toContain("题库里找不到这道题");
  });

  it("选择题错题保持原来的再做一遍", async () => {
    await render([choiceMistake]);
    expect(button("再做一遍")).toBeDefined();
    expect(button("再批一次")).toBeUndefined();
    expect(host.textContent).toContain("你当时选的：A. 0");
  });
});
