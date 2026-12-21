// @vitest-environment happy-dom
import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { answeredId, recentTurns } from "./suggest";

function user(id: string, text: string): UIMessage {
  return { id, role: "user", parts: [{ type: "text", text }] };
}

function assistant(id: string, parts: UIMessage["parts"]): UIMessage {
  return { id, role: "assistant", parts };
}

describe("recentTurns", () => {
  it("只要文字，图片和工具调用不参与", () => {
    const turns = recentTurns([
      user("u1", "极限怎么求？"),
      assistant("a1", [
        { type: "text", text: "先看能不能直接代入。" },
        { type: "file", mediaType: "image/jpeg", filename: "题.jpg", url: "data:image/jpeg;base64,AA" },
      ]),
      user("u2", "那什么时候不能代入？"),
    ]);

    expect(turns).toEqual([
      { role: "user", text: "极限怎么求？" },
      { role: "assistant", text: "先看能不能直接代入。" },
      { role: "user", text: "那什么时候不能代入？" },
    ]);
  });

  it("只留最近几轮，每条截到上限", () => {
    const long = "字".repeat(2000);
    const messages = Array.from({ length: 8 }, (_, index) => user(`u${index}`, long));

    const turns = recentTurns(messages);

    expect(turns).toHaveLength(6);
    expect(turns[0].text).toHaveLength(1200);
  });
});

describe("answeredId", () => {
  const answered = [user("u1", "问"), assistant("a1", [{ type: "text", text: "答" }])];

  it("回答完了才有，返回最后那条回答的 id", () => {
    expect(answeredId(answered, "ready")).toBe("a1");
    expect(answeredId(answered, "streaming")).toBeUndefined();
    expect(answeredId(answered, "submitted")).toBeUndefined();
  });

  it("最后是用户消息或者回答没有正文时不给", () => {
    expect(answeredId([...answered, user("u2", "再问")], "ready")).toBeUndefined();
    expect(answeredId([user("u1", "问"), assistant("a1", [])], "ready")).toBeUndefined();
  });

  it("有题在等学生作答时不给，答完了就给", () => {
    const quiz = (state: string) =>
      assistant("a2", [
        { type: "text", text: "来一道" },
        { type: "tool-ask_question", toolCallId: "q", state, input: {} } as UIMessage["parts"][number],
      ]);
    expect(answeredId([user("u1", "问"), quiz("input-available")], "ready")).toBeUndefined();
    expect(answeredId([user("u1", "问"), quiz("output-available")], "ready")).toBe("a2");
  });
});
