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

const assets = vi.hoisted(() => ({ bankAssetFiles: vi.fn() }));
vi.mock("../lib/bankAssets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/bankAssets")>();
  return { ...actual, bankAssetFiles: assets.bankAssetFiles };
});

// 题图显示走的是另一个缓存；测试里不发真实请求。
vi.mock("../hooks/useBankAssets", () => ({
  useBankAssets: () => ({}),
  useBankAsset: () => "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
  useBankMarkdown: (text: string) => text,
}));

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

const singleItem = question(21);
const singlePage: Page = {
  section: {
    ...page.section,
    id: "eng-2020-single",
    title: "一、选择题",
    kind: "single",
    material: null,
    score: 2,
    questions: [singleItem],
  },
  questions: [singleItem],
};

function render(
  target: Page,
  onSubmit: (question: BankQuestion, input: SubmitInput) => Promise<void> = async () => {},
  results: Record<string, Attempt> = {},
  active = false,
  onAsk?: (text: string, images?: File[]) => void,
) {
  const host = document.createElement("div");
  document.body.append(host);
  hosts.push(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => {
    root.render(
      <QuestionPage page={target} results={results} onSubmit={onSubmit} active={active} onAsk={onAsk} />,
    );
  });
  return host;
}

function button(host: HTMLElement, label: string) {
  return [...host.querySelectorAll("button")].find((item) => item.textContent?.replace(/\s+/g, "") === label);
}

/** 提交后父组件会把结果回传成 results；这里模拟同一次挂载下的 props 更新。 */
function showResult(
  target: Page,
  results: Record<string, Attempt>,
  onAsk?: (text: string, images?: File[]) => void,
) {
  const root = roots[roots.length - 1];
  act(() => {
    root.render(
      <QuestionPage page={target} results={results} onSubmit={async () => {}} active={false} onAsk={onAsk} />,
    );
  });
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

describe("教学按钮", () => {
  const wrong: Attempt = {
    correct: false,
    answer: { choices: [1] },
    explanation: null,
    solution: null,
    concept: "阅读理解",
  };

  it("答错后显示错因和变式，点击才把题干、所选、答案和考点交给提问", () => {
    const onAsk = vi.fn();
    const host = render(singlePage, async () => {}, {}, false, onAsk);
    expect(button(host, "为什么错")).toBeUndefined();

    act(() => host.querySelectorAll<HTMLButtonElement>(".bank-option")[2].click());
    expect(onAsk).not.toHaveBeenCalled();
    showResult(singlePage, { "eng-21": wrong }, onAsk);

    const why = button(host, "为什么错");
    const variant = button(host, "来一道变式");
    expect(why).toBeTruthy();
    expect(variant).toBeTruthy();
    expect(button(host, "我讲讲")).toBeUndefined();
    expect(host.querySelectorAll(".ant-btn-variant-text")).toHaveLength(2);

    act(() => {
      why?.click();
      why?.click();
    });
    expect(onAsk).toHaveBeenCalledOnce();
    const text = onAsk.mock.calls[0][0] as string;
    expect(text).toContain("第 21 题问的是什么？");
    expect(text).toContain("C. 丙");
    expect(text).toContain("正确答案：B. 乙");
    expect(text).toContain("考点：阅读理解");
    expect(text).toContain("错因");

    act(() => variant?.click());
    expect(onAsk).toHaveBeenCalledTimes(2);
    expect(onAsk.mock.calls[1][0]).toContain("变式题");
    expect(onAsk.mock.calls[1][0]).toContain("阅读理解");
    expect(onAsk.mock.calls[1][0]).toContain("一次只出一道");
  });

  it("答对后只显示我讲讲，点了才让学生自己讲思路", () => {
    const onAsk = vi.fn();
    const host = render(singlePage, async () => {}, {}, false, onAsk);
    act(() => host.querySelectorAll<HTMLButtonElement>(".bank-option")[0].click());
    showResult(singlePage, { "eng-21": attempt() }, onAsk);

    expect(button(host, "我讲讲")).toBeTruthy();
    expect(button(host, "为什么错")).toBeUndefined();
    expect(button(host, "来一道变式")).toBeUndefined();
    expect(onAsk).not.toHaveBeenCalled();

    act(() => button(host, "我讲讲")?.click());
    expect(onAsk).toHaveBeenCalledOnce();
    const text = onAsk.mock.calls[0][0] as string;
    expect(text).toContain("用自己的话");
    expect(text).toContain("关键一步");
    expect(text).toContain("不要重讲整题");
    expect(text).toContain("第 21 题问的是什么？");
    expect(text).toContain("正确答案：A. 甲");
    expect(text).toContain("考点：阅读理解");
  });

  it("问问 AI 把这一页的题图一起交给提问", async () => {
    const file = new File(["png"], "1.png", { type: "image/png" });
    assets.bankAssetFiles.mockResolvedValue([file]);
    assets.bankAssetFiles.mockClear();
    const withImage: Page = {
      ...singlePage,
      questions: [
        {
          ...singleItem,
          images: ["cs408/2016/1.png"],
          stem: "看图：/bank/assets/cs408/2016/1.png 这道题选什么？",
        },
      ],
    };
    const onAsk = vi.fn();
    const host = render(withImage, async () => {}, {}, false, onAsk);

    await act(async () => button(host, "问问AI")?.click());

    expect(assets.bankAssetFiles).toHaveBeenCalledWith(["cs408/2016/1.png"]);
    expect(onAsk).toHaveBeenCalledWith(expect.stringContaining("请说明每道题为什么这么选"), [file]);
  });

  it("没有 onAsk 时不显示教学按钮", () => {
    const host = render(singlePage, async () => {}, { "eng-21": wrong });
    expect(button(host, "为什么错")).toBeUndefined();
    expect(button(host, "来一道变式")).toBeUndefined();
    expect(button(host, "我讲讲")).toBeUndefined();
  });
});
