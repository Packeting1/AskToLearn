// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import type { BankQuestion, Page } from "../lib/bank";
import { QuestionPage } from "./BankQuestion";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const hosts: HTMLElement[] = [];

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

function render(target: Page) {
  const host = document.createElement("div");
  document.body.append(host);
  hosts.push(host);
  act(() => {
    createRoot(host).render(
      <QuestionPage page={target} results={{}} onSubmit={async () => {}} active={false} />,
    );
  });
  return host;
}

afterEach(() => {
  hosts.splice(0).forEach((host) => host.remove());
  document.body.innerHTML = "";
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
});
