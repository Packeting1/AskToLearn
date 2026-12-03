// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Attempt, BankQuestion, Page } from "../lib/bank";
import { fetchAssist } from "../lib/api";
import { QuestionPage, type SubmitInput } from "./BankQuestion";

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, fetchAssist: vi.fn() };
});

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const assist = vi.mocked(fetchAssist);

const hosts: HTMLElement[] = [];
const roots: Root[] = [];

function question(number: number): BankQuestion {
  return {
    id: `eng-${number}`,
    paper_id: "eng-2020",
    section_id: "eng-2020-reading-1",
    subject: "english2",
    year: 2020,
    number,
    kind: "choice",
    score: 2,
    stem: `第 ${number} 题问的是什么？`,
    options: ["甲", "乙", "丙", "丁"],
    images: [],
    tags: ["阅读理解"],
    topic: "阅读理解",
    verify: "ok",
    retired: false,
  };
}

const page: Page = {
  section: {
    id: "eng-2020-reading-1",
    idx: 1,
    title: "Text 1",
    kind: "reading",
    instructions: "",
    material: "这是一篇很长的英文文章。".repeat(40),
    score: 4,
    questions: [question(21), question(22)],
  },
  questions: [question(21), question(22)],
};

function render(
  target: Page,
  onSubmit: (question: BankQuestion, input: SubmitInput) => Promise<void> = async () => {},
  results: Record<string, Attempt> = {},
  active = false,
) {
  const host = document.createElement("div");
  document.body.append(host);
  hosts.push(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => {
    root.render(
      <QuestionPage page={target} results={results} onSubmit={onSubmit} active={active} />,
    );
  });
  return host;
}

afterEach(() => {
  act(() => {
    roots.splice(0).forEach((root) => root.unmount());
  });
  hosts.splice(0).forEach((host) => host.remove());
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.restoreAllMocks();
  assist.mockReset();
});

describe("阅读题的版式", () => {
  it("默认只看文章，点「去答题」换成题目和选项，再点回文章", () => {
    const host = render(page);
    const reader = host.querySelector(".bank-reader");
    expect(reader?.className).toContain("is-reading");
    expect(reader?.className).not.toContain("is-open");
    // 只看文章时提交条也跟着题目一起藏起来，不会孤零零露在下面。
    expect(host.querySelector(".bank-reader-rail .bank-submit")).not.toBeNull();

    const toggle = () => host.querySelector<HTMLButtonElement>(".bank-reader-toggle");
    expect(toggle()?.textContent).toBe("去答题");
    act(() => toggle()?.click());
    expect(host.querySelector(".bank-reader")?.className).toContain("is-open");
    expect(toggle()?.textContent).toBe("看文章");

    act(() => toggle()?.click());
    expect(host.querySelector(".bank-reader")?.className).not.toContain("is-open");
  });

  it("完形填空还是文章和空格连在一起，不给切换按钮", () => {
    const cloze: Page = {
      ...page,
      section: { ...page.section, kind: "cloze", material: "Text with {{1}} blanks" },
    };
    const host = render(cloze);
    expect(host.querySelector(".bank-reader")?.className).not.toContain("is-reading");
    expect(host.querySelector(".bank-reader-toggle")).toBeNull();
  });

  it("没有题的一页只给一句说明，不按空数组下标崩掉", () => {
    const empty: Page = {
      section: { ...page.section, material: null, questions: [] },
      questions: [],
    };
    const host = render(empty);
    expect(host.textContent).toContain("这一页没有题目");
    expect(host.querySelector(".bank-option")).toBeNull();
  });

  it("选择题没有选项时说明选项在原图里", () => {
    const questionWithoutOptions = { ...question(21), options: [] };
    const host = render({
      section: { ...page.section, material: null, questions: [questionWithoutOptions] },
      questions: [questionWithoutOptions],
    });
    expect(host.textContent).toContain("选项在原图里");
  });

  it("一组提交还没回来时再点，不会把同一组重复发出去", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls: string[] = [];
    const onSubmit = vi.fn(async (item: BankQuestion) => {
      calls.push(item.id);
      await gate;
    });
    const host = render(page, onSubmit);
    const options = [...host.querySelectorAll<HTMLButtonElement>(".bank-option")];
    act(() => {
      options[0].click();
      options[4].click();
    });
    const submit = () =>
      [...host.querySelectorAll("button")].find(
        (item) => item.textContent?.replace(/\s+/g, "") === "提交这一组",
      );
    act(() => {
      submit()?.click();
      submit()?.click();
    });
    await act(async () => {});
    expect(calls).toEqual(["eng-21"]);

    release();
    await act(async () => {});
    expect(calls).toEqual(["eng-21", "eng-22"]);
  });
});

function attempt(): Attempt {
  return {
    correct: true,
    answer: { choices: [0] },
    explanation: null,
    solution: null,
    concept: "阅读理解",
  };
}

describe("页头提示", () => {
  it("默认取第一道未作答题，并把 section 材料和题干一起交给提示接口", async () => {
    assist.mockImplementation(async () => "先看文章第二段。");
    const host = render(page);
    expect(host.querySelector(".hint-trigger")).not.toBeNull();
    expect(assist).not.toHaveBeenCalled();

    await act(async () => host.querySelector<HTMLButtonElement>(".hint-trigger")?.click());
    expect(assist).toHaveBeenCalledExactlyOnceWith({
      trigger: "hint_request",
      level: 1,
      question: `${page.section.material}\n\n${question(21).stem}`,
      options: question(21).options,
      concept: question(21).topic,
    });
  });

  it("第一道题答过以后，目标换成下一道没作答的题", async () => {
    assist.mockImplementation(async () => "看这一段。");
    const host = render(page, async () => {}, { "eng-21": attempt() });

    await act(async () => host.querySelector<HTMLButtonElement>(".hint-trigger")?.click());
    expect(assist).toHaveBeenCalledWith(
      expect.objectContaining({
        question: expect.stringContaining(question(22).stem),
        options: question(22).options,
        concept: question(22).topic,
      }),
    );
    expect(assist).not.toHaveBeenCalledWith(
      expect.objectContaining({ question: expect.stringContaining(question(21).stem) }),
    );
  });

  it("材料只带前 1500 字，避免把整篇长文发出去", async () => {
    const material = "材料".repeat(1000);
    assist.mockImplementation(async () => "先看开头。");
    const host = render({ ...page, section: { ...page.section, material } });

    await act(async () => host.querySelector<HTMLButtonElement>(".hint-trigger")?.click());
    expect(assist).toHaveBeenCalledWith(
      expect.objectContaining({ question: `${material.slice(0, 1500)}\n\n${question(21).stem}` }),
    );
  });

  it("全部作答后不再显示提示入口，也不出现卡住提醒", () => {
    vi.useFakeTimers();
    assist.mockImplementation(async () => "提示");
    const host = render(page, async () => {}, { "eng-21": attempt(), "eng-22": attempt() }, true);

    expect(host.querySelector(".hint-trigger")).toBeNull();
    act(() => vi.advanceTimersByTime(120_000));
    expect(host.textContent).not.toContain("卡住了");
    expect(assist).not.toHaveBeenCalled();
  });

  it("卡住 120 秒才提醒；写下临时答案后取消提醒并重新计时", () => {
    vi.useFakeTimers();
    assist.mockImplementation(async () => "提示");
    const host = render(page, async () => {}, {}, true);

    expect(host.textContent).not.toContain("卡住了");
    act(() => vi.advanceTimersByTime(120_000));
    expect(host.textContent).toContain("卡住了？可以要一个提示");
    expect(assist).not.toHaveBeenCalled();

    act(() => host.querySelector<HTMLButtonElement>(".bank-option")?.click());
    expect(host.textContent).not.toContain("卡住了");
    act(() => vi.advanceTimersByTime(120_000));
    expect(host.textContent).not.toContain("卡住了");
  });
});
