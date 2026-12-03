// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ToolCall } from "../lib/messages";
import { fetchAssist } from "../lib/api";
import { QuizCard } from "./QuizCard";

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, fetchAssist: vi.fn() };
});

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const assist = vi.mocked(fetchAssist);

const input = {
  question: "极限 $\\lim_{x\\to0}\\frac{\\sin x}{x}$ 等于？",
  options: ["0", "1", "不存在"],
  answer: 1,
  explanation: "这是第一个重要极限。",
  concept: "重要极限",
};

function call(state: string, extra: Partial<ToolCall> = {}): ToolCall {
  return { key: "q1", name: "ask_question", state, input, ...extra };
}

let host: HTMLElement;
let root: Root;
let now = 0;

beforeEach(() => {
  now = 1000;
  assist.mockReset();
  vi.spyOn(performance, "now").mockImplementation(() => now);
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

function render(tool: ToolCall, onAnswer = vi.fn(), timed = true) {
  const view = (next: ToolCall) =>
    act(() => root.render(<QuizCard tool={next} timed={timed} onAnswer={onAnswer} />));
  view(tool);
  return { onAnswer, view };
}

const options = () => [...host.querySelectorAll<HTMLButtonElement>(".quiz-option")];
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);

describe("QuizCard", () => {
  it("题目还在生成时只显示出题中", () => {
    render(call("input-streaming", { input: { question: "半截" } }));
    expect(host.textContent).toContain("出题中");
    expect(options()).toHaveLength(0);
  });

  it("可作答时显示题干和选项（大按钮），点选后立刻揭晓对错和解析，并交回 choice 与耗时", () => {
    const { onAnswer, view } = render(call("input-available"));
    expect(options()).toHaveLength(3);
    expect(options().every((option) => !option.disabled)).toBe(true);
    expect(host.querySelector(".quiz-explanation")).toBeNull();

    now = 4200;
    act(() => options()[2].click());

    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({ choice: 2, elapsed_ms: 3200 });
    // 工具结果还没回到消息里，本地先揭晓。
    expect(options()[2].classList.contains("is-wrong")).toBe(true);
    expect(options()[1].classList.contains("is-correct")).toBe(true);
    expect(options().every((option) => option.disabled)).toBe(true);
    expect(host.querySelector(".quiz-explanation")?.textContent).toContain("这是第一个重要极限");
    expect(host.querySelector(".quiz-explanation")?.textContent).toContain("重要极限");
    expect(button("跳过")).toBeUndefined();

    view(call("output-available", { output: { choice: 2, elapsed_ms: 3200 } }));
    expect(options()[1].classList.contains("is-correct")).toBe(true);
    expect(onAnswer).toHaveBeenCalledOnce();
  });

  it("答对时只有正确项高亮", () => {
    render(call("input-available"));
    act(() => options()[1].click());
    expect(host.querySelectorAll(".is-correct")).toHaveLength(1);
    expect(host.querySelectorAll(".is-wrong")).toHaveLength(0);
  });

  it("快速连点两个选项只交一次作答", () => {
    const { onAnswer } = render(call("input-available"));
    act(() => {
      options()[1].click();
      options()[2].click();
    });
    expect(onAnswer).toHaveBeenCalledOnce();
  });

  it("耗时从卡片变成可作答起算，不是从挂载起", () => {
    const { onAnswer, view } = render(call("input-streaming", { input: undefined }));
    now = 5000;
    view(call("input-available"));
    now = 5700;
    act(() => options()[0].click());
    expect(onAnswer).toHaveBeenCalledWith({ choice: 0, elapsed_ms: 700 });
  });

  it("重开历史会话才第一次可作答的题（timed=false）不报耗时", () => {
    const { onAnswer } = render(call("input-available"), vi.fn(), false);
    now = 99_999;
    act(() => options()[1].click());
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({ choice: 1 });
  });

  it("以 output-available 挂载的题直接显示结果，不能再点", () => {
    const { onAnswer } = render(call("output-available", { output: { choice: 0 } }));
    expect(options()[0].classList.contains("is-wrong")).toBe(true);
    expect(options()[1].classList.contains("is-correct")).toBe(true);
    expect(options().every((option) => option.disabled)).toBe(true);
    act(() => options()[1].click());
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("跳过：交回 skipped，卡片显示已跳过，不揭晓答案", () => {
    const { onAnswer } = render(call("input-available"));
    act(() => button("跳过")?.click());
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({ skipped: true });
    expect(host.textContent).toContain("已跳过");
    expect(options()).toHaveLength(0);
  });

  it("已经被标成跳过的题（发新消息时顺手标的）显示已跳过", () => {
    render(call("output-available", { output: { skipped: true } }));
    expect(host.textContent).toContain("已跳过");
    expect(button("跳过")).toBeUndefined();
  });

  it("入参不合法（answer 越界）时提示出错，仍可跳过，不崩", () => {
    const { onAnswer } = render(call("input-available", { input: { ...input, answer: 7 } }));
    expect(host.textContent).toContain("这道题出错了");
    expect(options()).toHaveLength(0);
    act(() => button("跳过")?.click());
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({ skipped: true });
  });

  it("短选项在宽卡片里自动分列，列数能整除选项数", () => {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get: () => 400,
    });
    try {
      render(call("input-available"));
      const group = host.querySelector<HTMLElement>(".quiz-options");
      expect(group?.classList.contains("is-grid")).toBe(true);
      expect(group?.style.getPropertyValue("--option-columns")).toBe("3");
    } finally {
      if (original) Object.defineProperty(HTMLElement.prototype, "clientWidth", original);
      else Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
    }
  });

  it("选项按钮可用键盘聚焦，整组带标签", () => {
    render(call("input-available"));
    expect(host.querySelector('[role="group"]')?.getAttribute("aria-label")).toBe("选项");
    expect(options().every((option) => option.tagName === "BUTTON" && option.type === "button")).toBe(true);
  });

  it("可作答时才显示提示入口，不自动请求；提示逐级展开，收起后回到第一级", async () => {
    assist.mockImplementation(async (request) => `第 ${request.level} 级提示`);
    render(call("input-available"));

    expect(host.querySelector(".hint-trigger")).not.toBeNull();
    expect(host.querySelector(".hint-panel")).toBeNull();
    expect(assist).not.toHaveBeenCalled();

    await act(async () => host.querySelector<HTMLButtonElement>(".hint-trigger")?.click());
    expect(assist).toHaveBeenLastCalledWith({
      trigger: "hint_request",
      level: 1,
      question: input.question,
      options: input.options,
      concept: input.concept,
    });
    expect(host.querySelector(".hint-panel")?.textContent).toContain("第 1 级提示");

    await act(async () => host.querySelector<HTMLButtonElement>(".hint-more")?.click());
    expect(host.querySelector(".hint-panel")?.textContent).toContain("第 2 级提示");

    await act(async () => host.querySelector<HTMLButtonElement>(".hint-more")?.click());
    expect(host.querySelector(".hint-panel")?.textContent).toContain("第 3 级提示");
    expect(host.querySelector(".hint-more")).toBeNull();

    await act(async () => host.querySelector<HTMLButtonElement>(".hint-close")?.click());
    expect(host.querySelector(".hint-panel")).toBeNull();

    await act(async () => host.querySelector<HTMLButtonElement>(".hint-trigger")?.click());
    expect(assist).toHaveBeenLastCalledWith(expect.objectContaining({ level: 1 }));
    expect(host.querySelector(".hint-panel")?.textContent).toContain("第 1 级提示");
  });

  it("卡住 90 秒才在提示按钮旁提醒，且不自动请求", () => {
    vi.useFakeTimers();
    render(call("input-available"));

    expect(host.textContent).not.toContain("卡住了");
    act(() => vi.advanceTimersByTime(89_999));
    expect(host.textContent).not.toContain("卡住了");

    act(() => vi.advanceTimersByTime(1));
    expect(host.textContent).toContain("卡住了？可以要一个提示");
    expect(assist).not.toHaveBeenCalled();
  });

  it("作答后提示入口和卡住提醒都消失", async () => {
    assist.mockImplementation(async () => "先看条件");
    const { view } = render(call("input-available"));
    await act(async () => host.querySelector<HTMLButtonElement>(".hint-trigger")?.click());
    expect(host.querySelector(".hint-panel")).not.toBeNull();

    view(call("output-available", { output: { choice: 1 } }));
    expect(host.querySelector(".hint-trigger")).toBeNull();
    expect(host.querySelector(".hint-panel")).toBeNull();
    expect(host.textContent).not.toContain("卡住了");
  });
});
