import { describe, expect, it } from "vitest";

import {
  DEFAULT_QUOTE_QUESTION,
  MAX_QUOTE_CHARS,
  composeQuestion,
  limitQuote,
  splitQuote,
} from "./quote";

describe("composeQuestion / splitQuote", () => {
  it("没有引用时原样返回问题", () => {
    expect(composeQuestion(undefined, "  什么是极限？ ")).toBe("什么是极限？");
    expect(splitQuote("什么是极限？")).toEqual({ question: "什么是极限？" });
  });

  it("引用写成引用块，空一行后接问题", () => {
    expect(composeQuestion("第一行\n第二行", "为什么？")).toBe("> 第一行\n> 第二行\n\n为什么？");
  });

  it("只引用不写问题时补默认问题", () => {
    expect(composeQuestion("泰勒公式", "  ")).toBe(`> 泰勒公式\n\n${DEFAULT_QUOTE_QUESTION}`);
  });

  it("拼接后能拆回原来的引用和问题，包括空行和以 > 开头的行", () => {
    const quote = "第一段\n\n> 0 的情形\n第三段";
    const composed = composeQuestion(quote, "这里为什么成立？");
    expect(splitQuote(composed)).toEqual({ quote, question: "这里为什么成立？" });
  });

  it("引用后面直接跟文字（没有空行）时不当作引用", () => {
    expect(splitQuote("> 这是用户自己写的\n接着写")).toEqual({
      question: "> 这是用户自己写的\n接着写",
    });
  });

  it("只有引用块时问题为空", () => {
    expect(splitQuote("> 只有引用")).toEqual({ quote: "只有引用", question: "" });
  });
});

describe("limitQuote", () => {
  it("去掉首尾空白，过长时截断并加省略号", () => {
    expect(limitQuote("  abc \n")).toBe("abc");
    const long = limitQuote("x".repeat(MAX_QUOTE_CHARS + 50));
    expect(long).toHaveLength(MAX_QUOTE_CHARS + 1);
    expect(long.endsWith("…")).toBe(true);
  });
});
