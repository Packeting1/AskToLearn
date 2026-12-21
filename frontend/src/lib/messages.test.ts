import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import {
  answerBlocks,
  faviconOf,
  forStorage,
  imageSourcesOf,
  pendingAskStudent,
  resumeTrigger,
  skipPending,
  textOf,
  toolCallIds,
} from "./messages";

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

type ToolState = "input-streaming" | "input-available" | "output-available" | "output-error";

function tool(name: string, id: string, state: ToolState, extra: object = {}): UIMessage["parts"][number] {
  return { type: `tool-${name}`, toolCallId: id, state, input: {}, ...extra } as UIMessage["parts"][number];
}

describe("answerBlocks 里的卡片与客户端工具", () => {
  it("出题、询问、思维导图各自单独成块，不进思维链；前后的工具仍分开成链", () => {
    const message = assistant([
      search(),
      tool("ask_question", "q1", "input-available"),
      tool("web_fetch", "t2", "output-available"),
      tool("ask_bank_question", "bk1", "input-available"),
      tool("ask_student", "s1", "input-available"),
      tool("show_mindmap", "m1", "output-available"),
    ]);

    expect(answerBlocks(message).map((block) => block.kind)).toEqual([
      "tools",
      "card",
      "tools",
      "card",
      "card",
      "card",
    ]);
    const cards = answerBlocks(message).flatMap((block) => (block.kind === "card" ? [block.tool.name] : []));
    expect(cards).toEqual(["ask_question", "ask_bank_question", "ask_student", "show_mindmap"]);
  });

  it("AI 的建议卡单独成块，不进思维链", () => {
    const message = assistant([
      search(),
      tool("propose_action", "p1", "input-available"),
      search(),
    ]);

    expect(answerBlocks(message).map((block) => block.kind)).toEqual(["tools", "card", "tools"]);
    const card = answerBlocks(message).find((block) => block.kind === "card");
    expect(card?.kind === "card" && card.tool.name).toBe("propose_action");
  });

  it("看画板和记忆类工具仍然进思维链", () => {
    const message = assistant([
      tool("view_board", "b1", "output-available"),
      tool("remember", "r1", "output-available", { input: { text: "总漏负号" } }),
      tool("set_profile", "p1", "output-available", { input: { key: "goal", value: "北大" } }),
    ]);

    const [block] = answerBlocks(message);
    expect(answerBlocks(message)).toHaveLength(1);
    expect(block.kind === "tools" && block.items.map((item) => item.name)).toEqual([
      "view_board",
      "remember",
      "set_profile",
    ]);
  });
});

describe("resumeTrigger", () => {
  it("客户端工具刚有结果、同一条里没有还在等的：触发，返回这次调用的 id", () => {
    for (const name of ["ask_question", "ask_bank_question", "ask_student", "view_board"]) {
      expect(resumeTrigger([assistant([tool(name, "c1", "output-available")])])).toBe("c1");
    }
  });

  it("skipped 的题也触发，让模型接着讲", () => {
    const message = assistant([
      tool("ask_question", "q1", "output-available", { output: { skipped: true } }),
    ]);
    expect(resumeTrigger([message])).toBe("q1");
  });

  it("服务端工具刚跑完、show_mindmap、纯文字都不触发", () => {
    expect(resumeTrigger([assistant([search()])])).toBeUndefined();
    expect(resumeTrigger([assistant([tool("show_mindmap", "v1", "output-available")])])).toBeUndefined();
    expect(resumeTrigger([assistant([{ type: "text", text: "好", state: "done" }])])).toBeUndefined();
    expect(resumeTrigger([])).toBeUndefined();
  });

  it("建议卡接受或忽略都不续跑：界面已经过去了，不用模型再说话", () => {
    for (const output of [{ accepted: true }, { accepted: false }]) {
      const message = assistant([tool("propose_action", "p1", "output-available", { output })]);
      expect(resumeTrigger([message])).toBeUndefined();
    }
    // 同一条里就算还有别的工具，也不能因为建议卡把它捎上。
    expect(
      resumeTrigger([
        assistant([
          tool("ask_question", "q1", "output-available"),
          tool("propose_action", "p1", "output-available", { output: { accepted: true } }),
        ]),
      ]),
    ).toBeUndefined();
  });

  it("最后一个片段不是客户端工具（结果之后模型又说了话）不触发", () => {
    const message = assistant([
      tool("ask_question", "q1", "output-available"),
      { type: "text", text: "答对了", state: "done" },
    ]);
    expect(resumeTrigger([message])).toBeUndefined();
  });

  it("还有一道题没答、或者工具还在生成，不触发", () => {
    expect(
      resumeTrigger([
        assistant([tool("ask_question", "q1", "input-available"), tool("view_board", "b1", "output-available")]),
      ]),
    ).toBeUndefined();
    expect(resumeTrigger([assistant([tool("ask_question", "q1", "input-streaming")])])).toBeUndefined();
    expect(resumeTrigger([assistant([tool("ask_question", "q1", "output-error")])])).toBeUndefined();
  });

  it("最后一条不是助手消息不触发", () => {
    const question: UIMessage = { id: "u", role: "user", parts: [{ type: "text", text: "问" }] };
    expect(resumeTrigger([assistant([tool("ask_question", "q1", "output-available")]), question])).toBeUndefined();
  });
});

describe("skipPending", () => {
  it("把没答的 ask_question / ask_student 标成跳过，已答的和别的片段不动", () => {
    const answered = tool("ask_question", "q0", "output-available", { output: { choice: 1 } });
    const text: UIMessage["parts"][number] = { type: "text", text: "先讲", state: "done" };
    const messages = [
      assistant([text, answered, tool("ask_question", "q1", "input-available", { input: { a: 1 } })]),
      assistant([tool("ask_student", "s1", "input-available"), search()]),
    ];

    const [first, second] = skipPending(messages);
    expect(first.parts[0]).toBe(text);
    expect(first.parts[1]).toBe(answered);
    expect(first.parts[2]).toMatchObject({
      toolCallId: "q1",
      state: "output-available",
      input: { a: 1 },
      output: { skipped: true },
    });
    expect(second.parts[0]).toMatchObject({ state: "output-available", output: { skipped: true } });
    expect(second.parts[1]).toBe(messages[1].parts[1]);
  });

  it("聊天里的真题卡没答也算跳过，别让这一轮一直等着", () => {
    const messages = [assistant([tool("ask_bank_question", "bk1", "input-available")])];
    expect(skipPending(messages)[0].parts[0]).toMatchObject({
      toolCallId: "bk1",
      state: "output-available",
      output: { skipped: true },
    });
  });

  it("没理会的建议卡标成忽略，不会一直等着学生点", () => {
    const messages = [
      assistant([
        {
          type: "tool-propose_action",
          toolCallId: "p1",
          state: "input-available",
          input: { action: "open_plan", title: "定计划", detail: "排一下每天做什么" },
        } as UIMessage["parts"][number],
      ]),
    ];

    expect(skipPending(messages)[0].parts[0]).toMatchObject({
      toolCallId: "p1",
      state: "output-available",
      output: { accepted: false },
    });
  });

  it("没有要标的就原样返回同一个数组，别的客户端工具不碰", () => {
    const messages = [assistant([tool("view_board", "b1", "input-available"), search()])];
    expect(skipPending(messages)).toBe(messages);
  });
});

describe("pendingAskStudent", () => {
  it("取最后一条助手消息里还在等的询问", () => {
    const messages = [assistant([tool("ask_student", "s1", "input-available", { input: { question: "考哪里" } })])];
    expect(pendingAskStudent(messages)).toMatchObject({ key: "s1", name: "ask_student" });
  });

  it("答完了、还在生成、或者更早的消息里的都不算", () => {
    expect(pendingAskStudent([assistant([tool("ask_student", "s1", "output-available")])])).toBeUndefined();
    expect(pendingAskStudent([assistant([tool("ask_student", "s1", "input-streaming")])])).toBeUndefined();
    expect(
      pendingAskStudent([
        assistant([tool("ask_student", "s1", "input-available")]),
        { id: "u", role: "user", parts: [] },
        assistant([{ type: "text", text: "好", state: "done" }]),
      ]),
    ).toBeUndefined();
  });
});

describe("toolCallIds", () => {
  it("收集所有消息里的工具调用 id", () => {
    const ids = toolCallIds([assistant([tool("ask_question", "q1", "input-available"), search()])]);
    expect([...ids].sort()).toEqual(["q1", "t1"]);
  });
});

describe("imageSourcesOf", () => {
  it("只收工具结果里的 http(s) 地址：正文、出错、还没回来的都不算", () => {
    const message = assistant([
      { type: "text", text: "图在 https://made-up.example.com/a.png", state: "done" },
      tool("web_search", "t1", "output-available", {
        output: [{ url: "https://a.com/page", title: "甲" }],
      }),
      tool("web_fetch", "t2", "output-available", {
        output: "见图 https://img.example.com/b.png。",
      }),
      tool("web_fetch", "t3", "output-error", { errorText: "超时" }),
      tool("web_fetch", "t4", "input-available", { input: { url: "https://c.com/x.png" } }),
    ]);

    expect([...imageSourcesOf(message)].sort()).toEqual([
      "https://a.com/page",
      "https://img.example.com/b.png",
    ]);
  });

  it("Markdown 图片语法里的地址也认：收尾的括号不算地址", () => {
    const message = assistant([
      tool("web_fetch", "t1", "output-available", {
        output: "![受力图](https://img.example.com/b.png)",
      }),
    ]);

    expect(imageSourcesOf(message).has("https://img.example.com/b.png")).toBe(true);
  });
});

describe("faviconOf", () => {
  it("取站点的 favicon.ico，解析不出站点时没有", () => {
    expect(faviconOf("https://a.com/x/y?z=1")).toBe("https://a.com/favicon.ico");
    expect(faviconOf("data:text/plain,hi")).toBeUndefined();
    expect(faviconOf("不是网址")).toBeUndefined();
  });
});

describe("forStorage", () => {
  it("去掉思考片段，别的片段和消息本身都不动", () => {
    const question: UIMessage = { id: "q", role: "user", parts: [{ type: "text", text: "明天天气" }] };
    const answer = assistant([
      { type: "reasoning", text: "先查一下", state: "done" },
      search(),
      { type: "text", text: "明天晴。", state: "done" },
    ]);

    const [keptQuestion, keptAnswer] = forStorage([question, answer]);
    expect(keptQuestion).toBe(question);
    expect(keptAnswer.parts.map((part) => part.type)).toEqual(["tool-web_search", "text"]);
    expect(answer.parts).toHaveLength(3);
    expect(textOf(keptAnswer)).toBe("明天晴。");
  });

  it("看画板拿到的图换成文字占位，空画板和别的工具结果不动", () => {
    const image = { kind: "binary", media_type: "image/png", data: "iVBORw0KGgo" };
    const empty = tool("view_board", "b2", "output-available", { output: { empty: true } });
    const answer = assistant([
      tool("view_board", "b1", "output-available", { output: image }),
      empty,
      tool("view_board", "b3", "input-available"),
      search(),
    ]);

    const [stored] = forStorage([answer]);
    expect(stored.parts[0]).toMatchObject({ toolCallId: "b1", output: "（画板图片已省略）" });
    expect(JSON.stringify(stored)).not.toContain("iVBORw0KGgo");
    expect(stored.parts[1]).toBe(empty);
    expect(stored.parts[3]).toBe(answer.parts[3]);
    expect(JSON.stringify(answer)).toContain("iVBORw0KGgo");
  });
});
