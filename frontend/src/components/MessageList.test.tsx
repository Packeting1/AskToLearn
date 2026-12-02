// @vitest-environment happy-dom
import type { UIMessage } from "ai";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NO_CAPABILITIES } from "../lib/api";
import type { ActionName } from "../lib/actions";
import type { ConversationSummary } from "../lib/history";
import type { ToolCall } from "../lib/messages";
import { MessageList } from "./MessageList";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const containers: HTMLElement[] = [];

afterEach(() => {
  containers.splice(0).forEach((container) => container.remove());
});

function user(id: string, text: string, image?: string): UIMessage {
  return {
    id,
    role: "user",
    parts: [
      ...(image
        ? [{ type: "file" as const, mediaType: "image/jpeg", filename: "题.jpg", url: image }]
        : []),
      { type: "text", text },
    ],
  };
}

function assistant(id: string, parts: UIMessage["parts"]): UIMessage {
  return { id, role: "assistant", parts };
}

function child(id: string, anchor: ConversationSummary["anchor"], turns = 1): ConversationSummary {
  return { id, title: id, updatedAt: 1, anchor, turns };
}

function quoteAnchor(messageId: string, quote: string): ConversationSummary["anchor"] {
  return { kind: "message", messageId, quote };
}

function render(
  messages: UIMessage[],
  options: {
    childSessions?: ConversationSummary[];
    onOpenChild?: (id: string) => void;
    showWelcome?: boolean;
    scrollToMessageId?: string;
    starters?: { label: string; text: string }[];
    onStart?: (text: string) => void;
    onToolOutput?: (tool: ToolCall, output: unknown) => void;
    onAction?: (action: ActionName) => boolean;
  } = {},
): HTMLElement {
  const container = document.createElement("div");
  document.body.append(container);
  containers.push(container);
  act(() => {
    createRoot(container).render(
      <MessageList
        messages={messages}
        status="ready"
        capabilities={NO_CAPABILITIES}
        speaking={null}
        showThinking
        childSessions={options.childSessions ?? []}
        onSpeak={() => {}}
        onStopSpeak={() => {}}
        onOpenChild={options.onOpenChild ?? (() => {})}
        onToolOutput={options.onToolOutput}
        onAction={options.onAction}
        showWelcome={options.showWelcome}
        scrollToMessageId={options.scrollToMessageId}
        starters={options.starters}
        onStart={options.onStart}
        endRef={{ current: null }}
      />,
    );
  });
  return container;
}

describe("MessageList", () => {
  it("用户消息里的图片可以点开预览，引用单独显示", () => {
    const container = render([
      user("u1", "> 引用的原文\n\n这题怎么做？", "data:image/jpeg;base64,AA"),
    ]);

    const image = container.querySelector("img.ant-image-img");
    expect(image?.getAttribute("src")).toBe("data:image/jpeg;base64,AA");
    expect(container.querySelector(".question-quote")?.textContent).toBe("引用的原文");
    expect(container.querySelector(".question-text")?.textContent).toBe("这题怎么做？");

    // 能预览时图片上才有遮罩。
    expect(container.querySelector(".ant-image-cover")).not.toBeNull();
  });

  it("scrollToMessageId 滚到那条回答并短暂高亮，找不到就不动", () => {
    vi.useFakeTimers();
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push((this as HTMLElement).dataset.messageId ?? "");
    };
    const messages = [
      user("u1", "问"),
      assistant("a1", [{ type: "text", text: "甲", state: "done" }]),
      assistant("a2", [{ type: "text", text: "乙", state: "done" }]),
    ];

    const container = render(messages, { scrollToMessageId: "a1" });
    expect(scrolled).toEqual(["a1"]);
    expect(container.querySelector('[data-message-id="a1"]')?.classList.contains("answer-flash")).toBe(true);
    expect(container.querySelector('[data-message-id="a2"]')?.classList.contains("answer-flash")).toBe(false);

    act(() => vi.advanceTimersByTime(2000));
    expect(container.querySelector(".answer-flash")).toBeNull();

    render(messages, { scrollToMessageId: "nope" });
    expect(scrolled).toEqual(["a1"]);
    vi.useRealTimers();
  });

  it("思考、工具、来源、正文按模型输出的顺序排开", () => {
    const container = render([
      user("u1", "问"),
      assistant("a1", [
        { type: "reasoning", text: "先想一想", state: "done" },
        {
          type: "tool-web_search",
          toolCallId: "t1",
          state: "output-available",
          input: { query: "极限定义" },
          output: "结果",
        },
        { type: "source-url", sourceId: "s1", url: "https://a.com/x", title: "甲站" },
        { type: "reasoning", text: "再想一想", state: "done" },
        { type: "text", text: "最终答案", state: "done" },
      ]),
    ]);
    const html = container.innerHTML;
    // 思考默认收起，正文不在页面里，只能认思考块本身。
    const order = [
      html.indexOf("thinking-block"),
      html.indexOf("联网搜索"),
      html.indexOf("参考了 1 个网页"),
      html.lastIndexOf("thinking-block"),
      html.indexOf("最终答案"),
    ];

    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order[0]).not.toBe(order[3]);
    expect(order).toEqual([...order].sort((x, y) => x - y));
  });

  it("子会话的气泡一个一个排在回答末尾，带引用前 12 字和轮数", () => {
    const quote = "泰勒公式是把函数展开成多项式的方法";
    const container = render(
      [
        user("u1", "问"),
        assistant("a1", [
          { type: "text", text: "第一段\n\n第二段", state: "done" },
          { type: "source-url", sourceId: "s1", url: "https://a.com/x", title: "甲站" },
        ]),
        assistant("a2", [{ type: "text", text: "别的回答", state: "done" }]),
      ],
      {
        childSessions: [
          child("c1", quoteAnchor("a1", quote), 2),
          child("c2", quoteAnchor("a1", "拉格朗日\n余项"), 1),
          child("c3", quoteAnchor("a1", ""), 3),
          child("c4", quoteAnchor("a2", "别的引用"), 1),
          child("c5", { kind: "file", fileId: "f", name: "x.pdf" }, 1),
        ],
      },
    );

    const chips = (message: string) =>
      Array.from(container.querySelectorAll(`[data-message-id="${message}"] .btw-chip`)).map(
        (chip) => chip.textContent,
      );
    expect(chips("a1")).toEqual([
      "「泰勒公式是把函数展开成多…」 · 2 轮",
      "「拉格朗日 余项」 · 1 轮",
      "顺便一提 · 3 轮",
    ]);
    expect(chips("a2")).toEqual(["「别的引用」 · 1 轮"]);

    // 气泡在正文和来源之后、整条回答的最后。
    const answer = container.querySelector('[data-message-id="a1"]') as HTMLElement;
    const last = answer.lastElementChild as HTMLElement;
    expect(last.className).toBe("btw-chips");
    expect(answer.innerHTML.indexOf("第二段")).toBeLessThan(answer.innerHTML.indexOf("btw-chips"));
    expect(answer.innerHTML.indexOf("参考了 1 个网页")).toBeLessThan(
      answer.innerHTML.indexOf("btw-chips"),
    );
  });

  it("空会话的欢迎页下面显示起手按钮，点击把对应文字交出去", () => {
    const onStart = vi.fn();
    const container = render([], {
      starters: [
        { label: "考我一道题", text: "考我一道题。" },
        { label: "复习到期的 2 个知识点", text: "复习一下" },
      ],
      onStart,
    });

    expect(container.textContent).toContain("遇到不会的题目，直接问我");
    const buttons = Array.from(container.querySelectorAll(".starters button"));
    expect(buttons.map((button) => button.textContent)).toEqual(["考我一道题", "复习到期的 2 个知识点"]);
    act(() => (buttons[1] as HTMLElement).click());
    expect(onStart).toHaveBeenCalledExactlyOnceWith("复习一下");
  });

  it("没有起手按钮、子会话、已有消息时都不显示起手区", () => {
    const starters = [{ label: "考我一道题", text: "x" }];
    expect(render([]).querySelector(".starters")).toBeNull();
    expect(render([], { starters, showWelcome: false }).querySelector(".starters")).toBeNull();
    expect(render([user("u1", "问")], { starters }).querySelector(".starters")).toBeNull();
  });

  it("出题、询问、图示单独成块，不进思维链；没答完的询问消息里不显示，答完留一行小字", () => {
    const quiz = {
      question: "1+1？",
      options: ["1", "2"],
      answer: 1,
      explanation: "加法",
      concept: "加法",
    };
    const ask = { question: "考哪里？", options: ["北大"], allow_text: false };
    const container = render([
      user("u1", "问"),
      assistant("a1", [
        { type: "tool-ask_question", toolCallId: "q1", state: "input-available", input: quiz },
        {
          type: "tool-show_visual",
          toolCallId: "v1",
          state: "output-available",
          input: { title: "图", html: "<p>x</p>", height: 300 },
          output: "ok",
        },
        { type: "tool-ask_student", toolCallId: "s1", state: "input-available", input: ask },
      ] as UIMessage["parts"]),
      assistant("a2", [
        { type: "tool-ask_student", toolCallId: "s2", state: "output-available", input: ask, output: { choice: 0 } },
      ] as UIMessage["parts"]),
      assistant("a3", [
        { type: "tool-ask_student", toolCallId: "s3", state: "input-available", input: ask },
      ] as UIMessage["parts"]),
    ]);

    const first = container.querySelector('[data-message-id="a1"]') as HTMLElement;
    expect(first.querySelectorAll(".quiz-card")).toHaveLength(1);
    expect(first.querySelector(".ask-note")).toBeNull();
    expect(first.querySelectorAll(".answer-tools")).toHaveLength(0);
    expect(first.querySelector("iframe.visual-frame")?.getAttribute("sandbox")).toBe("allow-scripts");
    expect(container.querySelector('[data-message-id="a2"] .ask-note')?.textContent).toBe(
      "AI 问了：考哪里？；你答：北大",
    );
    // 只有一个还没答的询问：整条消息什么都没有，不留空气泡。
    expect(container.querySelector('[data-message-id="a3"]')).toBeNull();
  });

  it("图示：入参还在流式时显示「正在画图…」，内容缺失或无效时不建 iframe", () => {
    const container = render([
      user("u1", "问"),
      assistant("a1", [
        { type: "tool-show_visual", toolCallId: "v1", state: "input-streaming", input: { title: "图" } },
        { type: "tool-show_visual", toolCallId: "v2", state: "input-available", input: { title: "坏图" } },
      ] as UIMessage["parts"]),
    ]);

    const answer = container.querySelector('[data-message-id="a1"]') as HTMLElement;
    expect(answer.querySelector(".visual-pending")?.textContent).toBe("正在画图…");
    expect(answer.querySelector("iframe")).toBeNull();
    expect(answer.querySelector(".visual-invalid")?.textContent).toBe("图形内容无效");
  });

  it("看画板和记忆工具进思维链，展开只看到一句话，不打印图片数据", () => {
    const image = { kind: "binary", media_type: "image/png", data: "iVBORw0KGgo" };
    const container = render([
      user("u1", "问"),
      assistant("a1", [
        { type: "tool-view_board", toolCallId: "b1", state: "output-available", input: {}, output: image },
        { type: "tool-view_board", toolCallId: "b2", state: "output-available", input: {}, output: { empty: true } },
        { type: "tool-remember", toolCallId: "r1", state: "output-available", input: { text: "总漏负号" }, output: "ok" },
      ] as UIMessage["parts"]),
    ]);

    const titles = Array.from(container.querySelectorAll(".ant-thought-chain-node-title")).map((el) => el.textContent);
    expect(titles).toEqual(["查看画板", "查看画板", "记下了"]);
    expect(container.textContent).toContain("总漏负号");
    for (const index of [0, 1]) {
      act(() => container.querySelectorAll<HTMLElement>(".ant-thought-chain-node-title")[index]?.click());
    }
    expect(container.textContent).toContain("已查看");
    expect(container.textContent).toContain("画板是空的");
    expect(container.innerHTML).not.toContain("iVBORw0KGgo");
  });

  it("AI 的建议卡：接受后把动作交给外面并回填，忽略只回填", () => {
    const suggestion = {
      action: "open_plan",
      title: "把接下来两周的计划定下来",
      detail: "你刚做完一套卷，正好按这次的弱项排一下每天做什么。",
    };
    const tool: UIMessage["parts"][number] = {
      type: "tool-propose_action",
      toolCallId: "p1",
      state: "input-available",
      input: suggestion,
    };
    const onToolOutput = vi.fn();
    const onAction = vi.fn((action: ActionName) => action === "open_plan");
    const container = render([user("u1", "问"), assistant("a1", [tool])], { onToolOutput, onAction });

    expect(container.querySelector(".action-card .action-title")?.textContent).toBe(suggestion.title);
    act(() =>
      [...container.querySelectorAll("button")]
        .find((item) => item.textContent?.replace(/\s/g, "") === "好，带我去")
        ?.click(),
    );
    expect(onAction).toHaveBeenCalledExactlyOnceWith("open_plan");
    expect(onToolOutput).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ key: "p1", name: "propose_action" }),
      { accepted: true },
    );
    expect(container.textContent).toContain("已打开学习计划");
  });

  it("AI 的建议卡：点「不用了」只回填忽略，不碰界面", () => {
    const tool: UIMessage["parts"][number] = {
      type: "tool-propose_action",
      toolCallId: "p1",
      state: "input-available",
      input: { action: "open_settings", title: "调一下朗读语速", detail: "觉得念得太快时可以直接改。" },
    };
    const onToolOutput = vi.fn();
    const onAction = vi.fn(() => true);
    const container = render([user("u1", "问"), assistant("a1", [tool])], { onToolOutput, onAction });

    act(() =>
      [...container.querySelectorAll("button")]
        .find((item) => item.textContent?.replace(/\s/g, "") === "不用了")
        ?.click(),
    );
    expect(onToolOutput).toHaveBeenCalledExactlyOnceWith(expect.anything(), { accepted: false });
    expect(onAction).not.toHaveBeenCalled();
    expect(container.textContent).toContain("已忽略这条建议");
  });

  it("点气泡打开对应的子会话", () => {
    const onOpenChild = vi.fn();
    const container = render(
      [user("u1", "问"), assistant("a1", [{ type: "text", text: "答", state: "done" }])],
      {
        childSessions: [child("c1", quoteAnchor("a1", "甲"), 1), child("c2", quoteAnchor("a1", "乙"), 1)],
        onOpenChild,
      },
    );

    act(() => (container.querySelectorAll(".btw-chip")[1] as HTMLElement).click());
    expect(onOpenChild).toHaveBeenCalledExactlyOnceWith("c2");
  });
});
