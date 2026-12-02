import { describe, expect, it } from "vitest";

import type { ExamMistake } from "./bankExam";
import {
  FOLD_LIMIT,
  behaviorLine,
  byLoss,
  clampTab,
  compareByLoss,
  mistakeDiscussionPrompt,
  paragraphs,
  ratioOf,
  slowestFirst,
  splitFold,
  stemPreview,
  toneOf,
} from "./examResult";

describe("成绩页的纯函数", () => {
  it("页签下标夹在范围内，坏值回到第一页", () => {
    expect(clampTab(-3)).toBe(0);
    expect(clampTab(9)).toBe(3);
    expect(clampTab(2)).toBe(2);
    expect(clampTab(Number.NaN)).toBe(0);
  });

  it("得分率夹在 0–1，满分为 0 时当 0", () => {
    expect(ratioOf(40, 50)).toBe(0.8);
    expect(ratioOf(60, 50)).toBe(1);
    expect(ratioOf(5, 0)).toBe(0);
    expect(toneOf(0.49)).toBe("low");
    expect(toneOf(0.5)).toBe("mid");
    expect(toneOf(0.8)).toBe("high");
  });

  it("考点按丢分降序，丢分相同保持原顺序", () => {
    const sorted = byLoss([
      { topic: "甲", score: 9, max: 10 },
      { topic: "乙", score: 2, max: 10 },
      { topic: "丙", score: 9, max: 10 },
      { topic: "丁", score: 5, max: 10 },
    ]);
    expect(sorted.map((item) => item.topic)).toEqual(["乙", "丁", "甲", "丙"]);
    expect(compareByLoss([{ lost: 1 }, { lost: 4 }, { lost: 1 }])).toEqual([{ lost: 4 }, { lost: 1 }, { lost: 1 }]);
  });

  it("折叠只留前 6 项", () => {
    const items = Array.from({ length: 9 }, (_, index) => index);
    const { head, rest } = splitFold(items);
    expect(head).toHaveLength(FOLD_LIMIT);
    expect(rest).toEqual([6, 7, 8]);
  });

  it("每题用时从长到短，没记录的排最后", () => {
    const order = slowestFirst([
      { question_id: "a", number: 1, elapsed_ms: null },
      { question_id: "b", number: 2, elapsed_ms: 5000 },
      { question_id: "c", number: 3, elapsed_ms: 9000 },
    ]).map((item) => item.number);
    expect(order).toEqual([3, 2, 1]);
  });

  it("观察正文按换行分段，题干预览去掉题图", () => {
    expect(paragraphs("第一段\n\n 第二段 \n")).toEqual(["第一段", "第二段"]);
    expect(stemPreview("看图：\n![](/bank/assets/a.png)  求值")).toBe("看图： 求值");
  });

  it("行为摘要只写有的项", () => {
    expect(behaviorLine(undefined)).toBe("");
    expect(
      behaviorLine({
        view_ms: 52_000,
        first_input_ms: 8_000,
        input_ms: 0,
        edits: 2,
        choice_changes: [],
        text_changes: [],
        focus_away: 0,
        board_used: true,
        board_strokes: 3,
        board_ms: 1000,
      }),
    ).toBe("停留 52 秒 · 8 秒后开始作答 · 改动 2 次 · 用了草稿");
  });

  it("问 AI 的提问带题干、选项、作答和正确答案", () => {
    const mistake: ExamMistake = {
      question_id: "q1",
      number: 3,
      kind: "single",
      topic: "考点甲",
      stem: "题干",
      options: ["甲", "乙"],
      images: [],
      choice: [1],
      answer: { choices: [0] },
      explanation: null,
      solution: null,
      score: 0,
      max_score: 1,
    };
    const prompt = mistakeDiscussionPrompt("2024 政治", mistake, "B");
    expect(prompt).toContain("第 3 题");
    expect(prompt).toContain("A. 甲");
    expect(prompt).toContain("我的作答：B");
    expect(prompt).toContain("正确答案：A");
  });
});
