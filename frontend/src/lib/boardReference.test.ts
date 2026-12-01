import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { boardReference } from "./boardReference";

type Part = UIMessage["parts"][number];

const user = (...parts: Part[]): UIMessage => ({ id: "u1", role: "user", parts });
const assistant = (...parts: Part[]): UIMessage => ({ id: "a1", role: "assistant", parts });

const quiz = (question: string): Part =>
  ({
    type: "tool-ask_question",
    toolCallId: "q1",
    state: "output-available",
    input: { question, options: ["A", "B"], answer: 0 },
    output: { choice: 0 },
  }) as Part;

describe("全屏画板的题目参照", () => {
  it("优先取最近一次出的题", () => {
    const messages = [
      user({ type: "text", text: "考我一道题" } as Part),
      assistant(quiz("求 $\\lim_{x\\to0} \\frac{\\sin x}{x}$")),
    ];
    expect(boardReference(messages)?.text).toContain("\\lim");
  });

  it("没有出题时退回最近一条提问，引用块去掉、带图就给图", () => {
    const quote = user(
      { type: "text", text: "> 引用的一段原文\n> 第二行\n\n那这一步为什么？" } as Part,
      { type: "file", mediaType: "image/jpeg", filename: "题.jpg", url: "data:image/jpeg;base64,QQ==" } as Part,
    );
    const reference = boardReference([assistant({ type: "text", text: "先这样" } as Part), quote]);
    expect(reference?.text).toBe("那这一步为什么？");
    expect(reference?.image).toBe("data:image/jpeg;base64,QQ==");
  });

  it("只有引用没有自己的问题时没有参照；完全没有消息也没有", () => {
    expect(boardReference([user({ type: "text", text: "> 只有引用" } as Part)])).toBeUndefined();
    expect(boardReference([])).toBeUndefined();
  });

  it("题干太长时截断", () => {
    const long = boardReference([assistant(quiz("题".repeat(5000)))]);
    expect(long?.text).toHaveLength(4000);
  });
});
