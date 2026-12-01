import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { answerBlocks, faviconOf, textOf, withoutReasoning } from "./messages";

function assistant(parts: UIMessage["parts"]): UIMessage {
  return { id: "a", role: "assistant", parts };
}

function search(): UIMessage["parts"][number] {
  return {
    type: "tool-web_search",
    toolCallId: "t1",
    state: "output-available",
    input: { query: "明天天气" },
    output: "晴，18~26 度",
  } as UIMessage["parts"][number];
}

describe("answerBlocks", () => {
  it("按模型输出的顺序分块：思考、工具、来源、思考、正文", () => {
    const message = assistant([
      { type: "reasoning", text: "先查一下天气", state: "done" },
      search(),
      { type: "source-url", sourceId: "s1", url: "https://weather.example.com/a", title: "天气" },
      { type: "reasoning", text: "查到了，可以回答", state: "done" },
      { type: "text", text: "明天晴。", state: "done" },
    ]);

    expect(answerBlocks(message).map((block) => block.kind)).toEqual([
      "reasoning",
      "tools",
      "sources",
      "reasoning",
      "text",
    ]);
  });

  it("同一批来源合成一块、同一个网址只留一条，图标取站点的 favicon", () => {
    const message = assistant([
      { type: "source-url", sourceId: "s1", url: "https://a.com/x", title: "甲" },
      { type: "source-url", sourceId: "s2", url: "https://a.com/x", title: "甲（重复）" },
      { type: "source-url", sourceId: "s3", url: "https://b.com/" },
    ]);

    const [block] = answerBlocks(message);
    expect(block).toEqual({
      kind: "sources",
      items: [
        { key: "https://a.com/x", title: "甲", url: "https://a.com/x", icon: "https://a.com/favicon.ico" },
        { key: "https://b.com/", title: "https://b.com/", url: "https://b.com/", icon: "https://b.com/favicon.ico" },
      ],
    });
  });

  it("中间换了别的块，后面的来源另起一块", () => {
    const message = assistant([
      { type: "source-url", sourceId: "s1", url: "https://a.com/", title: "甲" },
      { type: "text", text: "先看第一个结果", state: "done" },
      { type: "source-url", sourceId: "s2", url: "https://b.com/", title: "乙" },
    ]);

    expect(answerBlocks(message).map((block) => block.kind)).toEqual(["sources", "text", "sources"]);
  });

  it("连着调用的工具合成一条思维链，状态和参数都留着", () => {
    const message = assistant([
      search(),
      {
        type: "tool-web_fetch",
        toolCallId: "t2",
        state: "output-error",
        input: { url: "https://slow.example.com/" },
        errorText: "超时",
      } as UIMessage["parts"][number],
    ]);

    const [block] = answerBlocks(message);
    expect(block.kind).toBe("tools");
    if (block.kind !== "tools") return;
    expect(block.items).toEqual([
      {
        key: "t1",
        name: "web_search",
        state: "output-available",
        input: { query: "明天天气" },
        output: "晴，18~26 度",
      },
      {
        key: "t2",
        name: "web_fetch",
        state: "output-error",
        input: { url: "https://slow.example.com/" },
        output: undefined,
        errorText: "超时",
      },
    ]);
  });

  it("还在流式的正文和思考标成 streaming", () => {
    const message = assistant([
      { type: "reasoning", text: "想", state: "streaming" },
      { type: "text", text: "答", state: "streaming" },
    ]);

    expect(answerBlocks(message)).toEqual([
      { kind: "reasoning", text: "想", streaming: true },
      { kind: "text", text: "答", streaming: true },
    ]);
  });

  it("空的消息没有块，图片不参与分块", () => {
    expect(answerBlocks(assistant([]))).toEqual([]);
    expect(
      answerBlocks(
        assistant([
          { type: "file", mediaType: "image/jpeg", url: "data:image/jpeg;base64,AA" },
          { type: "text", text: "文字" },
        ]),
      ).map((block) => block.kind),
    ).toEqual(["text"]);
  });
});

describe("faviconOf", () => {
  it("取站点的 favicon.ico，解析不出站点时没有", () => {
    expect(faviconOf("https://a.com/x/y?z=1")).toBe("https://a.com/favicon.ico");
    expect(faviconOf("data:text/plain,hi")).toBeUndefined();
    expect(faviconOf("不是网址")).toBeUndefined();
  });
});

describe("withoutReasoning", () => {
  it("去掉思考片段，别的片段和消息本身都不动", () => {
    const question: UIMessage = { id: "q", role: "user", parts: [{ type: "text", text: "明天天气" }] };
    const answer = assistant([
      { type: "reasoning", text: "先查一下", state: "done" },
      search(),
      { type: "text", text: "明天晴。", state: "done" },
    ]);

    const [keptQuestion, keptAnswer] = withoutReasoning([question, answer]);
    expect(keptQuestion).toBe(question);
    expect(keptAnswer.parts.map((part) => part.type)).toEqual(["tool-web_search", "text"]);
    expect(answer.parts).toHaveLength(3);
    expect(textOf(keptAnswer)).toBe("明天晴。");
  });
});
