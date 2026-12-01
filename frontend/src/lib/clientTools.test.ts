import { describe, expect, it } from "vitest";

import {
  askNote,
  parseAsk,
  parseAskOutput,
  parseBankAnswer,
  parseBankAsk,
  parseMindmap,
  parseQuiz,
  parseQuizOutput,
  viewBoardOutput,
} from "./clientTools";

const quiz = {
  question: "$\\lim_{x\\to0}\\frac{\\sin x}{x}$ 等于？",
  options: ["0", "1", "不存在"],
  answer: 1,
  explanation: "重要极限。",
  concept: "重要极限",
};

describe("parseQuiz", () => {
  it("合法的入参原样解出来", () => {
    expect(parseQuiz(quiz)).toEqual(quiz);
  });

  it("选项数不对、answer 越界或不是整数、缺题干：都当作出错的题", () => {
    expect(parseQuiz({ ...quiz, options: ["只有一个"] })).toBeUndefined();
    expect(parseQuiz({ ...quiz, options: ["a", "b", "c", "d", "e", "f"] })).toBeUndefined();
    expect(parseQuiz({ ...quiz, answer: 3 })).toBeUndefined();
    expect(parseQuiz({ ...quiz, answer: -1 })).toBeUndefined();
    expect(parseQuiz({ ...quiz, answer: 0.5 })).toBeUndefined();
    expect(parseQuiz({ ...quiz, options: [1, 2] })).toBeUndefined();
    expect(parseQuiz({ ...quiz, question: "" })).toBeUndefined();
    expect(parseQuiz(undefined)).toBeUndefined();
    expect(parseQuiz([])).toBeUndefined();
  });

  it("解析和概念缺了就当空串", () => {
    expect(parseQuiz({ ...quiz, explanation: undefined, concept: 3 })).toMatchObject({
      explanation: "",
      concept: "",
    });
  });
});

describe("作答结果", () => {
  it("认得选择和跳过，别的形状没有结果", () => {
    expect(parseQuizOutput({ choice: 2, elapsed_ms: 900 })).toEqual({ choice: 2 });
    expect(parseQuizOutput({ skipped: true })).toEqual({ skipped: true });
    expect(parseQuizOutput("文字")).toBeUndefined();
    expect(parseQuizOutput({})).toBeUndefined();
  });
});

describe("parseAsk / askNote", () => {
  const input = { question: "你准备考哪所学校？", options: ["北大", "清华"], allow_text: true };

  it("选项 0~5 项、allow_text 缺省为 false", () => {
    expect(parseAsk(input)).toEqual({ question: "你准备考哪所学校？", options: ["北大", "清华"], allowText: true });
    expect(parseAsk({ question: "随便聊聊", options: [] })).toMatchObject({ options: [], allowText: false });
    expect(parseAsk({ question: "q", options: ["1", "2", "3", "4", "5", "6"] })).toBeUndefined();
    expect(parseAsk({ options: [] })).toBeUndefined();
  });

  it("答完后留一行小字：选了哪项、写了什么、或以后再说；没答完时没有", () => {
    expect(askNote(input, { choice: 1 })).toBe("AI 问了：你准备考哪所学校？；你答：清华");
    expect(askNote(input, { choice: 0, text: "数学系" })).toBe("AI 问了：你准备考哪所学校？；你答：北大，数学系");
    expect(askNote(input, { text: "复旦" })).toBe("AI 问了：你准备考哪所学校？；你答：复旦");
    expect(askNote(input, { skipped: true })).toBe("AI 问了：你准备考哪所学校？；你选择以后再说");
    expect(askNote(input, undefined)).toBeUndefined();
    expect(parseAskOutput({ choice: 1 })).toEqual({ choice: 1, text: undefined });
  });

  it("问题太长只留前 60 个字", () => {
    const note = askNote({ question: "问".repeat(100), options: [] }, { skipped: true });
    expect(note).toBe(`AI 问了：${"问".repeat(60)}…；你选择以后再说`);
  });
});

describe("真题卡", () => {
  it("入参只认 question_id，concept 缺了当空串", () => {
    expect(parseBankAsk({ question_id: "cs408-2017-8", concept: "折半查找" })).toEqual({
      questionId: "cs408-2017-8",
      concept: "折半查找",
    });
    expect(parseBankAsk({ question_id: "x" })).toEqual({ questionId: "x", concept: "" });
  });

  it("流式没到齐、id 是空串或不是字符串时还没有题", () => {
    expect(parseBankAsk({})).toBeUndefined();
    expect(parseBankAsk({ question_id: "" })).toBeUndefined();
    expect(parseBankAsk({ question_id: 3 })).toBeUndefined();
    expect(parseBankAsk(undefined)).toBeUndefined();
  });

  it("作答结果认单选、多选和跳过", () => {
    expect(parseBankAnswer({ choice: 2, elapsed_ms: 900 })).toEqual({ choice: 2 });
    expect(parseBankAnswer({ choice: [0, 2] })).toEqual({ choice: [0, 2] });
    expect(parseBankAnswer({ skipped: true })).toEqual({ skipped: true });
    expect(parseBankAnswer({ choice: ["a"] })).toBeUndefined();
    expect(parseBankAnswer({})).toBeUndefined();
    expect(parseBankAnswer(undefined)).toBeUndefined();
  });
});

describe("viewBoardOutput", () => {
  it("有图交 binary（base64 不带前缀），没有就是 empty", () => {
    expect(viewBoardOutput({ data: "AAAA", mediaType: "image/png" })).toEqual({
      kind: "binary",
      media_type: "image/png",
      data: "AAAA",
    });
    expect(viewBoardOutput(undefined)).toEqual({ empty: true });
  });
});

describe("parseMindmap", () => {
  it("大纲能解析时给出标题和树，缺标题用默认", () => {
    const result = parseMindmap({ title: "极限", outline: "极限\n  定义" });
    expect(result?.title).toBe("极限");
    expect(result?.root.children[0].text).toBe("定义");
    expect(parseMindmap({ outline: "根\n  子" })?.title).toBe("思维导图");
  });

  it("流式没到齐或大纲无效时是 undefined", () => {
    expect(parseMindmap({ title: "x" })).toBeUndefined();
    expect(parseMindmap({ outline: "只有根" })).toBeUndefined();
    expect(parseMindmap(undefined)).toBeUndefined();
  });
});
