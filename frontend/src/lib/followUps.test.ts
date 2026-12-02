import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { FOLLOW_UPS, followUpTarget } from "./followUps";

const user: UIMessage = { id: "u1", role: "user", parts: [{ type: "text", text: "问" }] };
const answer: UIMessage = { id: "a1", role: "assistant", parts: [{ type: "text", text: "答" }] };
const quiz = (state: string): UIMessage => ({
  id: "a2",
  role: "assistant",
  parts: [
    { type: "text", text: "来一道" },
    { type: "tool-ask_question", toolCallId: "q", state, input: {} } as UIMessage["parts"][number],
  ],
});

describe("followUpTarget", () => {
  it("生成结束后给最后一条回答", () => {
    expect(followUpTarget([user, answer], false)).toBe("a1");
  });

  it("生成中、最后一条是提问、没有正文时都不给", () => {
    expect(followUpTarget([user, answer], true)).toBeUndefined();
    expect(followUpTarget([answer, user], false)).toBeUndefined();
    expect(followUpTarget([user, { ...answer, parts: [] }], false)).toBeUndefined();
    expect(followUpTarget([], false)).toBeUndefined();
  });

  it("有题在等学生作答时不给，答完了就给", () => {
    expect(followUpTarget([user, quiz("input-available")], false)).toBeUndefined();
    expect(followUpTarget([user, quiz("output-available")], false)).toBe("a2");
  });

  it("三个追问的文字各不相同", () => {
    expect(new Set(FOLLOW_UPS.map((item) => item.text)).size).toBe(FOLLOW_UPS.length);
  });
});
