// @vitest-environment happy-dom
import type { UIMessage } from "ai";
import { IDBFactory } from "fake-indexeddb";
import { openHistory } from "../lib/history";
import type { ReactElement, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NO_CAPABILITIES } from "../lib/api";
import type { Suggestion, UiAction } from "../lib/actions";
import type { SpeakerState } from "../hooks/useSpeaker";
import type { ConversationSummary } from "../lib/history";
import type { Starter } from "../lib/learning";
import type { TodayPlan } from "../lib/plan";
import type { ToolCall } from "../lib/messages";
import { MessageList } from "./MessageList";
import type { TeacherBrief } from "./TodayBrief";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

// 生成式界面那包组件库是懒加载的，这里换成只念出地址集合的探针：本文件要看的是 MessageList 传了什么进去，
// 过滤规则本身在 GenerativeUI.test.tsx 里验。
vi.mock("./GenerativeUI", async () => {
  const { createElement, useContext } = await import("react");
  const { ImageSourcesContext } = await import("../lib/openui/image");
  return {
    GenerativeUI: () => createElement("div", { className: "genui" }, [...useContext(ImageSourcesContext)].join(" ")),
    GenerativeActionsProvider: ({ children }: { children: ReactNode }) => children,
  };
});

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

interface RenderOptions {
  childSessions?: ConversationSummary[];
  onOpenChild?: (id: string) => void;
  showWelcome?: boolean;
  scrollToMessageId?: string;
  starters?: Starter[];
  onStart?: (text: string) => void;
  todayPlan?: TodayPlan | null;
  brief?: TeacherBrief;
  onToolOutput?: (tool: ToolCall, output: unknown) => void;
  onAction?: (action: UiAction | Suggestion) => boolean;
  status?: "ready" | "submitted" | "streaming";
  speaking?: SpeakerState | null;
  tts?: boolean;
  onRegenerate?: () => void;
  onBookmarkAnswer?: (messageId: string, text: string) => Promise<boolean | void> | void;
  onEditQuestion?: (messageId: string, text: string) => void;
  answerExtra?: (message: UIMessage) => ReactNode;
}

function answerList(messages: UIMessage[], options: RenderOptions = {}): ReactElement {
  return (
    <MessageList
      messages={messages}
      status={options.status ?? "ready"}
      capabilities={{ ...NO_CAPABILITIES, tts: options.tts ?? false }}
      speaking={options.speaking ?? null}
      showThinking
      childSessions={options.childSessions ?? []}
      onSpeak={() => {}}
      onStopSpeak={() => {}}
      onOpenChild={options.onOpenChild ?? (() => {})}
      onToolOutput={options.onToolOutput}
      onAction={options.onAction}
      onRegenerate={options.onRegenerate}
      onBookmarkAnswer={options.onBookmarkAnswer}
      onEditQuestion={options.onEditQuestion}
      answerExtra={options.answerExtra}
      showWelcome={options.showWelcome}
      scrollToMessageId={options.scrollToMessageId}
      starters={options.starters}
      onStart={options.onStart}
      todayPlan={options.todayPlan}
      brief={options.brief}
      endRef={{ current: null }}
    />
  );
}

function createContainer(): HTMLElement {
  const container = document.createElement("div");
  document.body.append(container);
  containers.push(container);
  return container;
}

function render(messages: UIMessage[], options: RenderOptions = {}): HTMLElement {
  const container = createContainer();
  act(() => {
    createRoot(container).render(answerList(messages, options));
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

    const question = render(messages, { scrollToMessageId: "u1" });
    expect(question.querySelector(".question.answer-flash")).not.toBeNull();
    render(messages, { scrollToMessageId: "nope" });
    expect(scrolled).toEqual(["a1", "u1"]);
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

  it("生成式界面拿到的是这条回答里工具结果出现过的地址", () => {
    const fence = ["```openui", "root = Col([t])", 't = Title("示意")', "```"].join("\n");
    const container = render([
      user("u1", "这个图怎么理解"),
      assistant("a1", [
        // 界面写在工具结果前面也一样：地址来自整条回答，不靠先后顺序。
        { type: "text", text: fence, state: "done" },
        {
          type: "tool-web_fetch",
          toolCallId: "t1",
          state: "output-available",
          input: { url: "https://a.com/p" },
          output: "找到一张图：https://img.example.com/b.png",
        },
      ]),
    ]);

    expect(container.querySelector(".genui")?.textContent).toBe("https://img.example.com/b.png");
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

    // 气泡在正文和来源之后；再后面才是回答操作栏。
    const answer = container.querySelector('[data-message-id="a1"]') as HTMLElement;
    expect((answer.lastElementChild as HTMLElement).className).toBe("answer-actions");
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

  it("起手按钮里带入口的（模拟考）交给界面，不当作一句话发出去", () => {
    const onStart = vi.fn();
    const onAction = vi.fn(() => true);
    const container = render([], {
      starters: [{ label: "做一套模拟考", open: "open_exam" }],
      onStart,
      onAction,
    });

    act(() => container.querySelector<HTMLElement>(".starters button")?.click());

    expect(onAction).toHaveBeenCalledExactlyOnceWith("open_exam");
    expect(onStart).not.toHaveBeenCalled();
  });

  it("今天有计划时在起手按钮上方显示一张卡，点它去计划页；没有就不占位置", () => {
    const onAction = vi.fn(() => true);
    const plan: TodayPlan = {
      total: 3,
      done: 1,
      overdue: 1,
      items: [
        { id: 1, text: "极限 20 题", done: false, progress: 40 },
        { id: 2, text: "背单词", done: false, progress: 0 },
      ],
    };

    const container = render([], {
      todayPlan: plan,
      onAction,
      starters: [{ label: "考我一道题", text: "考我一道题。" }],
    });
    const card = container.querySelector<HTMLElement>(".today-plan");

    expect(card?.textContent).toContain("今天的计划");
    expect(card?.textContent).toContain("3 项，完成 1 项，含 1 项逾期");
    expect(card?.textContent).toContain("极限 20 题");
    expect(card?.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("40");
    // 卡片排在起手按钮上面，先看到今天要做什么。
    const starters = container.querySelector(".starters");
    expect(card && starters && card.compareDocumentPosition(starters)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );

    act(() => card?.click());
    expect(onAction).toHaveBeenCalledExactlyOnceWith("open_plan");

    expect(render([]).querySelector(".today-plan")).toBeNull();
  });

  it("欢迎页最上面显示老师状态，点开始复习交给界面", () => {
    const onAction = vi.fn(() => true);
    const container = render([], {
      onAction,
      brief: {
        now: new Date(2026, 0, 1, 9),
        dueCount: 12,
        examDaysLeft: 9,
        returningDays: 2,
        canReview: true,
        canPlan: true,
      },
    });

    expect(container.querySelector(".today-brief")?.textContent).toContain("12 个知识点到期");
    expect(container.querySelector(".today-brief")?.textContent).toContain("距考试 9 天");
    const review = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("开始复习"),
    );
    act(() => review?.click());
    expect(onAction).toHaveBeenCalledWith("start_review");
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
    expect(container.querySelector('[data-message-id="a2"] .ask-note')?.textContent).toBe(
      "AI 问了：考哪里？；你答：北大",
    );
    // 只有一个还没答的询问：整条消息什么都没有，不留空气泡。
    expect(container.querySelector('[data-message-id="a3"]')).toBeNull();
  });

  it("导图：入参还在流式时显示「正在整理导图…」，内容缺失或无效时显示提示", () => {
    const container = render([
      user("u1", "问"),
      assistant("a1", [
        { type: "tool-show_mindmap", toolCallId: "v1", state: "input-streaming", input: { title: "图" } },
        { type: "tool-show_mindmap", toolCallId: "v2", state: "input-available", input: { title: "坏图" } },
      ] as UIMessage["parts"]),
    ]);

    const answer = container.querySelector('[data-message-id="a1"]') as HTMLElement;
    expect(answer.querySelector(".visual-pending")?.textContent).toBe("正在整理导图…");
    expect(answer.querySelector(".visual-invalid")?.textContent).toBe("导图内容无效");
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
    const onAction = vi.fn((action: UiAction | Suggestion) =>
      typeof action === "string" ? action === "open_plan" : action.action === "open_plan",
    );
    const container = render([user("u1", "问"), assistant("a1", [tool])], { onToolOutput, onAction });

    expect(container.querySelector(".action-card .action-title")?.textContent).toBe(suggestion.title);
    act(() =>
      [...container.querySelectorAll("button")]
        .find((item) => item.textContent?.replace(/\s/g, "") === "好，带我去")
        ?.click(),
    );
    expect(onAction).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: "open_plan" }));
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


describe("回答的操作栏、追问与编辑提问", () => {
  const turns = (): UIMessage[] => [
    user("u1", "第一问"),
    assistant("a1", [{ type: "text", text: "第一答", state: "done" }]),
    user("u2", "第二问"),
    assistant("a2", [{ type: "text", text: "第二答", state: "done" }]),
  ];

  /** 等复制 / 收藏这类异步回调落地后的那次渲染。 */
  async function flush() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  it("复制整条回答：Markdown 原文进剪贴板，图标变成已复制", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      const container = render([
        user("u1", "问"),
        assistant("a1", [{ type: "text", text: "第一段\n\n第二段" }]),
      ]);
      const button = container.querySelector('[aria-label="复制回答"]') as HTMLElement;
      act(() => button.click());
      await flush();

      expect(writeText).toHaveBeenCalledExactlyOnceWith("第一段\n\n第二段");
      expect(container.querySelector('[aria-label="已复制"]')).not.toBeNull();
    } finally {
      delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });

  it("只有最后一条回答能重新生成，生成中不显示", () => {
    const onRegenerate = vi.fn();
    const container = render(turns(), { onRegenerate });
    expect(container.querySelector('[data-message-id="a1"] [aria-label="重新生成"]')).toBeNull();

    act(() => (container.querySelector('[data-message-id="a2"] [aria-label="重新生成"]') as HTMLElement).click());
    expect(onRegenerate).toHaveBeenCalledOnce();

    const streaming = render(turns(), { onRegenerate, status: "streaming" });
    expect(streaming.querySelector('[aria-label="重新生成"]')).toBeNull();
  });

  it("收藏整条回答：成功后变成已收藏，再点仍然可以再收藏一次", async () => {
    const onBookmarkAnswer = vi.fn(async () => true);
    const container = render(turns(), { onBookmarkAnswer });
    const saved = () => container.querySelector('[data-message-id="a2"] [aria-label="已收藏"]');
    expect(saved()).toBeNull();

    act(() => (container.querySelector('[data-message-id="a2"] [aria-label="收藏回答"]') as HTMLElement).click());
    await flush();
    expect(onBookmarkAnswer).toHaveBeenCalledExactlyOnceWith("a2", "第二答");
    expect(saved()).not.toBeNull();

    act(() => (saved() as HTMLElement).click());
    await flush();
    expect(onBookmarkAnswer).toHaveBeenCalledTimes(2);
  });

  it("收藏失败时按钮不变，可以再点一次", async () => {
    const onBookmarkAnswer = vi.fn(async () => false);
    const container = render(turns(), { onBookmarkAnswer });
    act(() => (container.querySelector('[data-message-id="a1"] [aria-label="收藏回答"]') as HTMLElement).click());
    await flush();
    expect(container.querySelector('[data-message-id="a1"] [aria-label="收藏回答"]')).not.toBeNull();
  });

  it("收藏还在提交时重复点击不会再发请求，成功后变成已收藏", async () => {
    let finish: (saved: boolean) => void = () => {};
    const request = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    const onBookmarkAnswer = vi.fn(() => request);
    const container = render(turns(), { onBookmarkAnswer });
    const button = container.querySelector('[data-message-id="a2"] [aria-label="收藏回答"]') as HTMLElement;

    act(() => {
      button.click();
      button.click();
    });
    expect(onBookmarkAnswer).toHaveBeenCalledOnce();
    expect(button.getAttribute("aria-busy")).toBe("true");

    await act(async () => {
      finish(true);
      await request;
    });
    expect(container.querySelector('[data-message-id="a2"] [aria-label="已收藏"]')).not.toBeNull();
  });

  it("生成中的最后一条回答只留朗读按钮，其余操作等结束后再出现", () => {
    const container = render(turns(), {
      status: "streaming",
      tts: true,
      speaking: { id: "a2", phase: "playing" },
      onRegenerate: vi.fn(),
      onBookmarkAnswer: vi.fn(),
      answerExtra: () => <span className="probe" />,
    });
    const actions = container.querySelector('[data-message-id="a2"] .answer-actions') as HTMLElement;

    expect(actions.querySelector('[aria-label="复制回答"]')).toBeNull();
    expect(actions.querySelector('[aria-label="收藏回答"]')).toBeNull();
    expect(actions.querySelector('[aria-label="重新生成"]')).toBeNull();
    expect(actions.querySelector(".probe")).toBeNull();
    expect(actions.querySelector('[aria-label="停止朗读"]')).not.toBeNull();
  });

  it("操作栏的空位只出现在最后一条回答上", () => {
    const container = render(turns(), { answerExtra: (message) => <span className="probe">{message.id}</span> });
    expect(container.querySelector('[data-message-id="a1"] .probe')).toBeNull();
    expect(container.querySelector('[data-message-id="a2"] .probe')?.textContent).toBe("a2");
  });

  it("编辑最后一条提问：预填原文、保留引用，确认后交出改过的文字", () => {
    const onEditQuestion = vi.fn();
    const container = render(
      [user("u1", "> 引用的原文\n\n原来的问题"), assistant("a1", [{ type: "text", text: "原来的回答" }])],
      { onEditQuestion },
    );
    expect(container.querySelectorAll('[aria-label="编辑提问"]')).toHaveLength(1);
    act(() => (container.querySelector('[aria-label="编辑提问"]') as HTMLElement).click());

    const field = container.querySelector('textarea[aria-label="编辑提问"]') as HTMLTextAreaElement;
    expect(field.value).toBe("原来的问题");
    expect(container.textContent).toContain("引用和图片保持不变");

    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    act(() => {
      setter?.call(field, "换个问法");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() =>
      (
        [...container.querySelectorAll("button")].find(
          (button) => button.textContent === "重新发送",
        ) as HTMLElement
      ).click(),
    );
    expect(onEditQuestion).toHaveBeenCalledExactlyOnceWith("u1", "> 引用的原文\n\n换个问法");
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("取消编辑：回到原来的提问，不交出去", () => {
    const onEditQuestion = vi.fn();
    const container = render(turns(), { onEditQuestion });
    act(() => (container.querySelector('[aria-label="编辑提问"]') as HTMLElement).click());
    act(() =>
      (
        [...container.querySelectorAll("button")].find(
          (button) => button.textContent?.replace(/\s/g, "") === "取消",
        ) as HTMLElement
      ).click(),
    );
    expect(container.querySelector("textarea")).toBeNull();
    expect(container.textContent).toContain("第二问");
    expect(onEditQuestion).not.toHaveBeenCalled();
  });

  it("只有最后一条提问能编辑，生成中不给入口", () => {
    const onEditQuestion = vi.fn();
    expect(render(turns(), { onEditQuestion }).querySelectorAll('[aria-label="编辑提问"]')).toHaveLength(1);
    expect(
      render(turns(), { onEditQuestion, status: "streaming" }).querySelector('[aria-label="编辑提问"]'),
    ).toBeNull();
  });
});


it("针对性短练仅在接受后打开，并携带学习目标", () => {
  const onAction = vi.fn(() => true);
  const onToolOutput = vi.fn();
  const node = render([assistant("a", [{ type: "dynamic-tool", toolName: "start_targeted_drill", toolCallId: "drill", state: "input-available", input: { topic: "窗口", objective: "辨析 rwnd" } }])], { onAction, onToolOutput });
  expect(node.textContent).toContain("辨析 rwnd");
  expect(onAction).not.toHaveBeenCalled();
  act(() => node.querySelector<HTMLButtonElement>(".action-buttons button")!.click());
  expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ concepts: ["窗口"], objective: "辨析 rwnd" }));
  expect(onToolOutput).toHaveBeenCalledWith(expect.anything(), { accepted: true });
});

it("不预览可直接拒绝本机检索，输出不含原文", () => {
  const onToolOutput = vi.fn();
  const node = render([assistant("a", [{ type: "dynamic-tool", toolName: "search_learning_history", toolCallId: "s", state: "input-available", input: { query: "窗口" } }])], { onToolOutput });
  expect(node.textContent).toContain("本机预览");
  expect(onToolOutput).not.toHaveBeenCalled();
  act(() => node.querySelectorAll<HTMLButtonElement>(".action-buttons button")[1].click());
  expect(onToolOutput).toHaveBeenCalledWith(expect.anything(), { skipped: true });
});


it("本机摘录仅在预览后明确确认才发出，恢复会话不再读取", async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  try {
    const store = openHistory();
    await store.save({ id: "history", updatedAt: 1, messages: [user("old", "我以为 rwnd 指发送窗口")] });
    const onToolOutput = vi.fn();
    const part = { type: "dynamic-tool", toolName: "search_learning_history", toolCallId: "s", input: { query: "rwnd" } } as const;
    const node = render([assistant("a", [{ ...part, state: "input-available" }])], { onToolOutput });
    const send = () => node.querySelector<HTMLButtonElement>(".action-buttons button")!.click();
    act(send);
    await vi.waitFor(() => expect(node.textContent).toContain("我以为 rwnd 指发送窗口"));
    expect(onToolOutput).not.toHaveBeenCalled();
    act(send);
    expect(onToolOutput).toHaveBeenCalledExactlyOnceWith(expect.anything(), { excerpts: [expect.stringContaining("学生「我以为 rwnd 指发送窗口」")] });
    const saved = render([assistant("a", [{ ...part, state: "output-available", output: onToolOutput.mock.calls[0][1] }])], { onToolOutput });
    expect(saved.textContent).toContain("已分享 1 段摘录");
    expect(saved.querySelector(".action-buttons")).toBeNull();
    expect(onToolOutput).toHaveBeenCalledOnce();
  } finally { vi.unstubAllGlobals(); }
});
