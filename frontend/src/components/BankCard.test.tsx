// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ToolCall } from "../lib/messages";
import { fetchAssist } from "../lib/api";
import { bankCache } from "../lib/bankCache";
import { BankCard } from "./BankCard";

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, fetchAssist: vi.fn() };
});

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const assist = vi.mocked(fetchAssist);

const question = {
  id: "cs408-2017-8",
  paper_id: "cs408-2017",
  section_id: "cs408-2017-s1",
  subject: "cs408",
  year: 2017,
  number: 8,
  kind: "single",
  score: 2,
  stem: "下列二叉树中，可能成为折半查找判定树的是 ______。",
  options: ["A 选项", "B 选项", "C 选项", "D 选项"],
  images: [],
  tags: ["查找"],
  topic: "顺序查找与折半查找",
  verify: "ok",
  retired: false,
};

const section = {
  id: "cs408-2017-s1",
  idx: 1,
  title: "一、单项选择题",
  kind: "single",
  score: 80,
  material: null,
  instructions: null,
  questions: [],
};

const wrong = { correct: false, answer: { choices: [1] }, explanation: "解析：折半查找的判定树…", solution: null, concept: "顺序查找与折半查找" };

let posts: { url: string; body: Record<string, unknown> }[] = [];

function json(body: unknown) {
  return new Response(JSON.stringify(body));
}

/** 取题和作答都打桩；真题卡的 id 由 AI 的入参决定，这里总会返回同一道题。 */
function serve(options: { detail?: "fail"; question?: object; result?: object; section?: object } = {}) {
  posts = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/bank/attempts")) {
      posts.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      return Promise.resolve(json(options.result ?? wrong));
    }
    if (options.detail === "fail") {
      return Promise.resolve(new Response(JSON.stringify({ detail: "没有这道题" }), { status: 404 }));
    }
    return Promise.resolve(json({ question: options.question ?? question, section: options.section ?? section }));
  });
}

let host: HTMLElement;
let root: Root;
let now = 0;

beforeEach(() => {
  now = 1000;
  assist.mockReset();
  bankCache.clear();
  vi.spyOn(performance, "now").mockImplementation(() => now);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function call(state: string, extra: Partial<ToolCall> = {}): ToolCall {
  return { key: "q1", name: "ask_bank_question", state, input: { question_id: "cs408-2017-8" }, ...extra };
}

async function render(tool: ToolCall, onAnswer = vi.fn(), timed = true, onAsk?: (text: string) => void) {
  const view = (next: ToolCall) =>
    act(() => root.render(<BankCard tool={next} timed={timed} onAnswer={onAnswer} onAsk={onAsk} />));
  view(tool);
  await act(async () => {});
  return { onAnswer, view };
}

const options = () => [...host.querySelectorAll<HTMLButtonElement>(".bank-option")];
// antd 会在两个汉字的按钮里插一个空格（"提 交"）。
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.replace(/\s+/g, "") === label);

describe("BankCard", () => {
  it("入参还没到齐时只显示正在取真题", async () => {
    serve();
    await render(call("input-streaming", { input: {} }));
    expect(host.textContent).toContain("正在取真题");
    expect(options()).toHaveLength(0);
  });

  it("取到题后显示题干和选项；点选立刻揭晓，并把 choice 与耗时交回后端", async () => {
    serve();
    const { onAnswer } = await render(call("input-available"));
    expect(host.textContent).toContain("2017 408 第 8 题");
    expect(host.textContent).toContain("折半查找判定树");
    expect(options()).toHaveLength(4);
    expect(options().every((option) => !option.disabled)).toBe(true);

    now = 4200;
    act(() => options()[2].click());
    await act(async () => {});

    expect(posts[0].body).toEqual({
      question_id: "cs408-2017-8",
      attempt_id: "q1",
      choice: 2,
      mode: "practice",
    });
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({ choice: 2, elapsed_ms: 3200 });
    expect(options()[1].classList.contains("is-correct")).toBe(true);
    expect(options()[2].classList.contains("is-wrong")).toBe(true);
    expect(host.textContent).toContain("答错了");
    expect(host.textContent).toContain("解析：折半查找的判定树");
    expect(button("跳过")).toBeUndefined();
  });

  it("重开历史会话时不报耗时", async () => {
    serve();
    const { onAnswer } = await render(call("input-available"), vi.fn(), false);
    act(() => options()[0].click());
    await act(async () => {});
    expect(onAnswer).toHaveBeenCalledWith({ choice: 0 });
  });

  it("多选题勾选后点提交，choice 是下标数组", async () => {
    serve({ question: { ...question, id: "politics-2018-20", kind: "multiple" } });
    const { onAnswer } = await render(call("input-available", { input: { question_id: "politics-2018-20" } }));
    act(() => options()[0].click());
    act(() => options()[2].click());
    expect(posts).toHaveLength(0);

    await act(async () => button("提交")?.click());
    expect(posts[0].body).toMatchObject({ choice: [0, 2] });
    expect(onAnswer).toHaveBeenCalledWith({ choice: [0, 2], elapsed_ms: 0 });
  });

  it("跳过：交回 skipped，卡片上留一句已跳过", async () => {
    serve();
    const { onAnswer } = await render(call("input-available"));
    await act(async () => button("跳过")?.click());
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({ skipped: true });
    expect(host.textContent).toContain("已跳过");
  });

  it("同一帧里连点两下只提交一次", async () => {
    serve();
    const { onAnswer } = await render(call("input-available"));
    act(() => {
      options()[0].click();
      options()[2].click();
    });
    await act(async () => {});

    expect(posts).toHaveLength(1);
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });

  it("选项超过 8 个时继续用字母标号，不会出现 undefined", async () => {
    serve({
      question: {
        ...question,
        options: Array.from({ length: 12 }, (_, index) => `选项 ${index + 1}`),
      },
    });
    await render(call("input-available"));
    const labels = [...host.querySelectorAll(".bank-letter")].map((item) => item.textContent);
    expect(labels).toHaveLength(12);
    expect(labels[8]).toBe("I");
    expect(labels[11]).toBe("L");
  });

  it("取不到题时给一句人话，仍然可以跳过", async () => {
    serve({ detail: "fail" });
    const { onAnswer } = await render(call("input-available"));
    expect(host.textContent).toContain("这道真题暂时取不到");
    await act(async () => button("跳过")?.click());
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({ skipped: true });
  });

  it("历史里的作答：按同一个 tool_call_id 再问一次后端，拿回答案和解析，不重复交回", async () => {
    serve();
    const { onAnswer } = await render(
      call("output-available", { output: { choice: 1, elapsed_ms: 800 } }),
    );
    expect(posts[0].body).toEqual({
      question_id: "cs408-2017-8",
      attempt_id: "q1",
      choice: 1,
      mode: "practice",
    });
    expect(host.textContent).toContain("答错了");
    expect(host.textContent).toContain("正确答案 B");
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("可作答时才显示提示入口，请求带题干、选项和考点，不自动请求", async () => {
    assist.mockImplementation(async () => "先看判定树的中序序列。");
    serve();
    await render(call("input-available"));

    expect(host.querySelector(".hint-trigger")).not.toBeNull();
    expect(host.querySelector(".hint-panel")).toBeNull();
    expect(assist).not.toHaveBeenCalled();

    await act(async () => host.querySelector<HTMLButtonElement>(".hint-trigger")?.click());
    expect(assist).toHaveBeenCalledExactlyOnceWith({
      trigger: "hint_request",
      level: 1,
      question: question.stem,
      options: question.options,
      concept: question.topic,
    });
    expect(host.querySelector(".hint-panel")?.textContent).toContain("先看判定树的中序序列");
  });

  it("没有题干时把 section material 交给提示接口", async () => {
    const material = "这是一段材料，题目只在材料里。";
    assist.mockImplementation(async () => "先读材料第一段。");
    serve({ question: { ...question, stem: "" }, section: { ...section, material } });
    await render(call("input-available"));

    await act(async () => host.querySelector<HTMLButtonElement>(".hint-trigger")?.click());
    expect(assist).toHaveBeenCalledWith(expect.objectContaining({ question: material }));
  });

  it("卡住 120 秒才提醒，不自动请求", async () => {
    vi.useFakeTimers();
    serve();
    await render(call("input-available"));

    expect(host.textContent).not.toContain("卡住了");
    act(() => vi.advanceTimersByTime(119_999));
    expect(host.textContent).not.toContain("卡住了");

    act(() => vi.advanceTimersByTime(1));
    expect(host.textContent).toContain("卡住了？可以要一个提示");
    expect(assist).not.toHaveBeenCalled();
  });

  it("作答后提示入口消失", async () => {
    assist.mockImplementation(async () => "先看条件。");
    serve();
    await render(call("input-available"));
    expect(host.querySelector(".hint-trigger")).not.toBeNull();

    act(() => options()[0].click());
    await act(async () => {});
    expect(host.querySelector(".hint-trigger")).toBeNull();
  });

  it("答错后显示错因和变式，点击才把题干、选项、所选、答案和考点交给提问通道", async () => {
    const onAsk = vi.fn();
    serve();
    await render(call("input-available"), vi.fn(), true, onAsk);
    expect(button("为什么错")).toBeUndefined();

    act(() => options()[2].click());
    await act(async () => {});
    expect(onAsk).not.toHaveBeenCalled();
    expect(button("我讲讲")).toBeUndefined();

    const why = button("为什么错");
    const variant = button("来一道变式");
    expect(why).toBeTruthy();
    expect(variant).toBeTruthy();
    expect(host.querySelectorAll(".ant-btn-variant-text")).toHaveLength(2);

    act(() => {
      why?.click();
      why?.click();
    });
    expect(onAsk).toHaveBeenCalledOnce();
    const wrong = onAsk.mock.calls[0][0] as string;
    expect(wrong).toContain(question.stem);
    expect(wrong).toContain("C. C 选项");
    expect(wrong).toContain("正确答案：B");
    expect(wrong).toContain("考点：顺序查找与折半查找");
    expect(wrong).toContain("错因");

    act(() => variant?.click());
    expect(onAsk).toHaveBeenCalledTimes(2);
    expect(onAsk.mock.calls[1][0]).toContain("变式题");
    expect(onAsk.mock.calls[1][0]).toContain(question.topic);
    expect(onAsk.mock.calls[1][0]).toContain("一次只出一道");
  });

  it("答对后只显示我讲讲，点了才让学生自己讲思路", async () => {
    const onAsk = vi.fn();
    serve({ result: { ...wrong, correct: true, answer: { choices: [2] } } });
    await render(call("input-available"), vi.fn(), true, onAsk);
    act(() => options()[2].click());
    await act(async () => {});

    expect(button("我讲讲")).toBeTruthy();
    expect(button("为什么错")).toBeUndefined();
    expect(button("来一道变式")).toBeUndefined();
    expect(onAsk).not.toHaveBeenCalled();

    act(() => button("我讲讲")?.click());
    expect(onAsk).toHaveBeenCalledOnce();
    const text = onAsk.mock.calls[0][0] as string;
    expect(text).toContain("用自己的话");
    expect(text).toContain("关键一步");
    expect(text).toContain("不要重讲整题");
    expect(text).toContain(question.stem);
    expect(text).toContain("正确答案：C");
    expect(text).toContain(question.topic);
  });

  it("跳过的题不显示教学按钮", async () => {
    const onAsk = vi.fn();
    serve();
    await render(call("input-available"), vi.fn(), true, onAsk);
    await act(async () => button("跳过")?.click());

    expect(host.textContent).toContain("已跳过");
    expect(button("为什么错")).toBeUndefined();
    expect(button("来一道变式")).toBeUndefined();
    expect(button("我讲讲")).toBeUndefined();
  });

  it("没有 onAsk 时答完也不显示教学按钮", async () => {
    serve();
    await render(call("input-available"));
    act(() => options()[0].click());
    await act(async () => {});

    expect(button("为什么错")).toBeUndefined();
    expect(button("来一道变式")).toBeUndefined();
    expect(button("我讲讲")).toBeUndefined();
  });
});
