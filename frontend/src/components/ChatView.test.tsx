// @vitest-environment happy-dom
import type { UIMessage } from "ai";
import { StrictMode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NO_CAPABILITIES } from "../lib/api";
import { clientContext } from "../lib/chat";
import type { BoardSnapshot } from "../lib/clientTools";
import { OVERVIEW_PROMPT } from "../lib/overview";
import { ChatView } from "./ChatView";

const speaker = vi.hoisted(() => ({
  state: null,
  speak: vi.fn(),
  begin: vi.fn(),
  push: vi.fn(),
  end: vi.fn(),
  stop: vi.fn(),
  prime: vi.fn(),
  setRate: vi.fn(),
}));
vi.mock("../hooks/useSpeaker", () => ({ useSpeaker: () => speaker }));
vi.mock("../lib/images", async (original) => ({
  ...(await original<typeof import("../lib/images")>()),
  prepareImage: async (file: File) => ({
    type: "file",
    mediaType: "image/jpeg",
    filename: file.name,
    url: "data:image/jpeg;base64,QQ==",
  }),
}));

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

type Chunk = Record<string, unknown>;

const quiz = {
  question: "1+1 等于几？",
  options: ["1", "2", "3"],
  answer: 1,
  explanation: "加法。",
  concept: "加法",
};

function stream(chunks: Chunk[]): Response {
  const body = [{ type: "start", messageId: "m1" }, { type: "start-step" }, ...chunks, { type: "finish-step" }, { type: "finish" }]
    .map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`)
    .join("");
  return new Response(`${body}data: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
}

function toolCall(name: string, id: string, input: unknown): Chunk[] {
  return [
    { type: "tool-input-start", toolCallId: id, toolName: name },
    { type: "tool-input-available", toolCallId: id, toolName: name, input },
  ];
}

const text = (value: string): Chunk[] => [
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: value },
  { type: "text-end", id: "t" },
];

/** 一段可以手动往里塞事件的流：用来模拟"回答还在生成时用户往上翻"。 */
function liveStream() {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  const body = new ReadableStream<Uint8Array>({
    start: (c) => {
      controller = c;
    },
  });
  function send(chunk: Chunk | "[DONE]") {
    const line = chunk === "[DONE]" ? "data: [DONE]\n\n" : `data: ${JSON.stringify(chunk)}\n\n`;
    controller?.enqueue(encoder.encode(line));
  }
  return {
    response: new Response(body, { headers: { "content-type": "text/event-stream" } }),
    send,
  };
}

let host: HTMLElement;
let root: Root;
let replies: Response[];
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  Object.values(speaker).forEach((value) => typeof value === "function" && "mockClear" in value && value.mockClear());
  replies = [];
  fetchMock = vi.fn(async () => replies.shift() ?? stream(text("好")));
  vi.stubGlobal("fetch", fetchMock);
  Element.prototype.scrollIntoView ??= () => {};
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function render(props: Partial<Parameters<typeof ChatView>[0]> = {}, strict = false) {
  const view = (
    <ChatView
      sessionId="c1"
      initialMessages={[]}
      capabilities={NO_CAPABILITIES}
      autoRead={false}
      speechRate={1}
      sendShortcut="enter"
      showThinking={false}
      thinking="default"
      onThinking={() => {}}
      detail="standard"
      onDetail={() => {}}
      onPersist={() => {}}
      getClientContext={() => clientContext({ file: { name: "真题.pdf" } })}
      {...props}
    />
  );
  act(() => root.render(strict ? <StrictMode>{view}</StrictMode> : view));
}

interface Sent {
  messages: UIMessage[];
  client_context?: { file: { name: string } | null };
}

const requests = () =>
  (fetchMock.mock.calls as [string, RequestInit][]).map(([, init]) => JSON.parse(String(init.body)) as Sent);

async function settle(count: number) {
  await act(async () => {
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(count));
    // 等流读完、状态回到 ready。
    await vi.waitFor(() => expect(host.querySelector(".ant-bubble-loading")).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

/** 等一帧（happy-dom 的 rAF 是定时器实现的）和流解析。 */
async function tick() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

async function ask(question: string) {
  const field = host.querySelector("textarea") as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  act(() => {
    setter?.call(field, question);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => {
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
}

const pending = (name: string, id: string, input: unknown): UIMessage => ({
  id: "a0",
  role: "assistant",
  parts: [{ type: `tool-${name}`, toolCallId: id, state: "input-available", input } as UIMessage["parts"][number]],
});

const lastMessage = (sent: Sent) => sent.messages[sent.messages.length - 1];

const lastPart = (sent: Sent) => {
  const { parts } = lastMessage(sent);
  return parts[parts.length - 1] as Record<string, unknown>;
};

describe("ChatView 的出题与续跑", () => {
  it("现场出的题：作答后自动再发一次请求，带 choice 和耗时，两次请求都带 client_context", async () => {
    replies.push(stream(toolCall("ask_question", "q1", quiz)));
    render();
    await ask("考我一道题");
    await settle(1);
    expect(host.querySelectorAll(".quiz-option")).toHaveLength(2 + 1);

    act(() => (host.querySelectorAll(".quiz-option")[0] as HTMLElement).click());
    await settle(2);

    const [first, second] = requests();
    expect(first.client_context?.file).toEqual({ name: "真题.pdf" });
    expect(second.client_context?.file).toEqual({ name: "真题.pdf" });
    expect(lastPart(second)).toMatchObject({
      toolCallId: "q1",
      state: "output-available",
      output: { choice: 0, elapsed_ms: expect.any(Number) },
    });
    expect(host.querySelector(".quiz-option.is-correct")).not.toBeNull();
  });

  it("重开历史会话后才作答的题：能续跑，但不报耗时", async () => {
    render({ initialMessages: [pending("ask_question", "q1", quiz)] });
    act(() => (host.querySelectorAll(".quiz-option")[1] as HTMLElement).click());
    await settle(1);

    expect(lastPart(requests()[0])).toMatchObject({ output: { choice: 1 } });
    expect(lastPart(requests()[0]).output).not.toHaveProperty("elapsed_ms");
  });

  it("跳过也触发续跑", async () => {
    render({ initialMessages: [pending("ask_question", "q1", quiz)] });
    act(() => ([...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "跳过") as HTMLElement).click());
    await settle(1);
    expect(lastPart(requests()[0]).output).toEqual({ skipped: true });
  });

  it("没作答就发新消息：把题标成跳过，只发这一次请求", async () => {
    render({ initialMessages: [pending("ask_question", "q1", quiz)] });
    await ask("换个话题");
    await settle(1);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 80)));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [sent] = requests();
    expect(sent.messages).toHaveLength(2);
    expect(sent.messages[0].parts[0]).toMatchObject({ state: "output-available", output: { skipped: true } });
    expect(sent.messages[1]).toMatchObject({ role: "user" });
    expect(host.textContent).toContain("已跳过");
  });

  it("show_visual 刚展示完不触发续跑", async () => {
    replies.push(
      stream([
        ...toolCall("show_visual", "v1", { title: "图", html: "<p/>", height: 300 }),
        { type: "tool-output-available", toolCallId: "v1", output: "已展示" },
      ]),
    );
    render();
    await ask("画个图");
    await settle(1);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 80)));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("续跑后模型一个字也没回，同一个结果不会再触发请求", async () => {
    replies.push(stream(toolCall("ask_question", "q1", quiz)), stream([]));
    render();
    await ask("考我");
    await settle(1);
    act(() => (host.querySelectorAll(".quiz-option")[1] as HTMLElement).click());
    await settle(2);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("ChatView 的询问卡片", () => {
  const ask_student = { question: "你准备考哪里？", options: ["北大", "清华"], allow_text: false };

  it("停靠在输入框上方，答完后卡片消失、消息里留一行小字，并续跑", async () => {
    render({ initialMessages: [pending("ask_student", "s1", ask_student)] });
    const card = host.querySelector(".chat-input .ask-card");
    expect(card).not.toBeNull();
    expect(card?.nextElementSibling?.querySelector("textarea")).not.toBeNull();
    expect(host.querySelector(".message-list .ask-card")).toBeNull();

    // antd 会在两个汉字的按钮文字中间补空格。
    act(() => ([...card!.querySelectorAll("button")].find((b) => b.textContent?.replace(/\s/g, "") === "清华") as HTMLElement).click());
    await settle(1);

    expect(lastPart(requests()[0])).toMatchObject({ toolCallId: "s1", output: { choice: 1 } });
    expect(host.querySelector(".ask-card")).toBeNull();
    expect(host.querySelector(".ask-note")?.textContent).toBe("AI 问了：你准备考哪里？；你答：清华");
  });

  it("学生直接发新消息就是跳过：卡片消失，只发一次请求", async () => {
    render({ initialMessages: [pending("ask_student", "s1", ask_student)] });
    await ask("先帮我看道题");
    await settle(1);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 80)));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(requests()[0].messages[0].parts[0]).toMatchObject({ output: { skipped: true } });
    expect(host.querySelector(".ask-card")).toBeNull();
  });

  it("子会话里继承来的上下文不弹询问卡", () => {
    render({ initialMessages: [pending("ask_student", "s1", ask_student)], contextCount: 1 });
    expect(host.querySelector(".ask-card")).toBeNull();
  });
});

describe("ChatView 的建议卡", () => {
  const suggestion = {
    action: "open_plan",
    title: "把接下来两周的计划定下来",
    detail: "你刚做完一套卷，正好按这次的弱项排一下每天做什么。",
  };
  const click = (label: string) =>
    act(() =>
      ([...host.querySelectorAll("button")].find((b) => b.textContent?.replace(/\s/g, "") === label) as HTMLElement).click(),
    );

  it("点「好」调用 onAction 并回填 accepted，不让模型再说话", async () => {
    const onAction = vi.fn(() => true);
    render({ initialMessages: [pending("propose_action", "p1", suggestion)], onAction });

    click("好，带我去");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 60)));

    expect(onAction).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: "open_plan" }));
    // 界面已经过去了，不需要模型再回一句，所以一个请求都不发。
    expect(fetchMock).not.toHaveBeenCalled();
    expect(host.textContent).toContain("已打开学习计划");

    await ask("接着讲");
    await settle(1);
    expect(requests()[0].messages[0].parts[0]).toMatchObject({
      toolCallId: "p1",
      state: "output-available",
      output: { accepted: true },
    });
  });

  it("点「不用了」只回填 ignored，不碰界面", async () => {
    const onAction = vi.fn(() => true);
    render({ initialMessages: [pending("propose_action", "p1", suggestion)], onAction });

    click("不用了");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 60)));

    expect(onAction).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(host.textContent).toContain("已忽略这条建议");

    await ask("换个话题");
    await settle(1);
    expect(requests()[0].messages[0].parts[0]).toMatchObject({ output: { accepted: false } });
  });

  it("没理会就发新消息：建议卡标成忽略，只发这一次请求", async () => {
    const onAction = vi.fn(() => true);
    render({ initialMessages: [pending("propose_action", "p1", suggestion)], onAction });

    await ask("先不去了");
    await settle(1);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 60)));

    expect(onAction).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(requests()[0].messages[0].parts[0]).toMatchObject({ output: { accepted: false } });
  });
});

describe("ChatView 的 view_board", () => {
  const snapshot: BoardSnapshot = { data: "QUJD", mediaType: "image/png" };

  it("画板有内容：把图作为 binary 结果交回，并续跑", async () => {
    replies.push(stream(toolCall("view_board", "b1", {})));
    const onViewBoard = vi.fn(async () => snapshot);
    render({ onViewBoard });
    await ask("我做完了，看看");
    await settle(2);

    expect(onViewBoard).toHaveBeenCalledOnce();
    expect(lastPart(requests()[1])).toMatchObject({
      toolCallId: "b1",
      state: "output-available",
      output: { kind: "binary", media_type: "image/png", data: "QUJD" },
    });
    expect(host.textContent).toContain("查看画板");
    expect(host.textContent).not.toContain("QUJD");
  });

  it.each([
    ["画板是空的", async () => undefined],
    ["没有画板（子会话）", undefined],
    ["导出失败", async () => Promise.reject(new Error("坏了"))],
  ])("%s：交回 empty", async (_, onViewBoard) => {
    replies.push(stream(toolCall("view_board", "b1", {})));
    render({ onViewBoard });
    await ask("看看");
    await settle(2);
    expect(lastPart(requests()[1]).output).toEqual({ empty: true });
  });
});

describe("ChatView 的自动发送与起手按钮", () => {
  it("autoSend 在 StrictMode 下也只发一次，发的是那段文字", async () => {
    render({ autoSend: "复习一下" }, true);
    await settle(1);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 80)));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(lastMessage(requests()[0]).parts[0]).toMatchObject({ text: "复习一下" });
  });

  it("没有 autoSend 就什么都不发", async () => {
    render({}, true);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 80)));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("点欢迎页的起手按钮等于发送对应文字", async () => {
    render({ starters: [{ label: "考我一道题", text: "考我一道题。" }] });
    const button = [...host.querySelectorAll("button")].find((b) => b.textContent === "考我一道题");
    act(() => button?.click());
    await settle(1);

    expect(lastMessage(requests()[0]).parts[0]).toMatchObject({ text: "考我一道题。" });
  });
});

describe("ChatView 的整理菜单与语音概览", () => {
  const answered: UIMessage[] = [
    { id: "u0", role: "user", parts: [{ type: "text", text: "讲讲极限" }] },
    { id: "a0", role: "assistant", parts: [{ type: "text", text: "极限是……" }] },
  ];
  let slot: HTMLElement;

  beforeEach(() => {
    slot = document.createElement("div");
    document.body.append(slot);
  });
  afterEach(() => slot.remove());

  const tts = { ...NO_CAPABILITIES, tts: true };
  const organize = () => slot.querySelector("button") as HTMLButtonElement;

  function pick(label: string) {
    act(() => organize().click());
    const item = [...document.querySelectorAll(".ant-dropdown-menu-item")].find((i) => i.textContent === label);
    act(() => (item as HTMLElement).click());
  }

  it("还没有回答时不可用", () => {
    render({ capabilities: tts, organizeSlot: slot });
    expect(organize().disabled).toBe(true);
  });

  it("没有朗读能力时菜单里没有语音概览", () => {
    render({ initialMessages: answered, organizeSlot: slot });
    act(() => organize().click());
    const items = [...document.querySelectorAll(".ant-dropdown-menu-item")].map((i) => i.textContent);
    expect(items).toEqual(["画成思维导图"]);
  });

  it("画成思维导图：自动发送固定提问", async () => {
    render({ initialMessages: answered, capabilities: tts, organizeSlot: slot });
    pick("画成思维导图");
    await settle(1);
    expect(lastMessage(requests()[0]).parts[0]).toMatchObject({ text: "把这次对话的知识点整理成一张思维导图。" });
    expect(speaker.speak).not.toHaveBeenCalled();
  });

  it("语音概览：自动朗读关着也读出来，之后普通提问不再读", async () => {
    render({ initialMessages: answered, capabilities: tts, organizeSlot: slot });
    pick("语音概览");
    await settle(1);
    expect(lastMessage(requests()[0]).parts[0]).toMatchObject({ text: OVERVIEW_PROMPT });
    expect(speaker.prime).toHaveBeenCalled();
    expect(speaker.speak).toHaveBeenCalledTimes(1);
    expect(speaker.speak).toHaveBeenCalledWith("m1", "好");

    await ask("再问一个");
    await settle(2);
    expect(speaker.speak).toHaveBeenCalledTimes(1);
  });
});

describe("ChatView 随消息附带画板", () => {
  const board = () => new File(["x"], "画板.png", { type: "image/png" });
  const files = (sent: Sent) => lastMessage(sent).parts.filter((part) => part.type === "file");

  it("画板有变化才附，没变化不重复，再画一笔又附", async () => {
    const onQuoteBoard = vi.fn(async () => board());
    render({ onQuoteBoard, attachBoard: true, boardSignature: "1:1:a" });
    await ask("第一问");
    await settle(1);
    await ask("第二问");
    await settle(2);
    render({ onQuoteBoard, attachBoard: true, boardSignature: "2:3:b" });
    await ask("第三问");
    await settle(3);

    expect(requests().map((sent) => files(sent).length)).toEqual([1, 0, 1]);
  });

  it("没开自动附带、画板是空的、子会话（没有画板）都不附", async () => {
    render({ onQuoteBoard: async () => board(), attachBoard: false, boardSignature: "1:1:a" });
    await ask("关着");
    await settle(1);
    render({ onQuoteBoard: async () => undefined, attachBoard: true, boardSignature: "" });
    await ask("空画板");
    await settle(2);
    render({ attachBoard: true, boardSignature: "1:1:a" });
    await ask("子会话");
    await settle(3);

    expect(requests().map((sent) => files(sent).length)).toEqual([0, 0, 0]);
  });

  it("手动点过「画板」的这块不再自动重复附", async () => {
    render({
      capabilities: { ...NO_CAPABILITIES, vision: true },
      onQuoteBoard: async () => board(),
      attachBoard: true,
      boardSignature: "1:1:a",
    });
    const button = host.querySelector<HTMLButtonElement>('button[aria-label="画板"]');
    await act(async () => {
      button?.click();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    await ask("看看");
    await settle(1);

    expect(files(requests()[0])).toHaveLength(1);
  });
});

describe("画板里问 AI 的预填", () => {
  it("带 send 的预填直接发出，画板图跟着走，而且只发一次", async () => {
    const image = new File(["x"], "画板.png", { type: "image/png" });
    render({ prefill: { id: 7, text: "看看我写得对不对", files: [image], send: true } });
    await settle(1);

    const [sent] = requests();
    expect(lastMessage(sent).parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "text", text: "看看我写得对不对" }),
        expect.objectContaining({ type: "file", mediaType: "image/jpeg" }),
      ]),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((host.querySelector("textarea") as HTMLTextAreaElement).value).toBe("");
  });

  it("不带 send 的预填只填进输入框，不自动发", () => {
    render({ prefill: { id: 8, text: "AI 觉得：第二步错了", files: [] } });
    expect((host.querySelector("textarea") as HTMLTextAreaElement).value).toContain("第二步错了");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("ChatView 的回到最新按钮", () => {
  const answered: UIMessage[] = [
    { id: "u0", role: "user", parts: [{ type: "text", text: "讲讲极限" }] },
    { id: "a0", role: "assistant", parts: [{ type: "text", text: "极限是……" }] },
  ];
  let scrollIntoView: ReturnType<typeof vi.fn>;
  let scrolling: HTMLElement;
  let top = 0;
  let scrollHeight = 2000;

  beforeEach(() => {
    top = 0;
    scrollHeight = 2000;
    scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView as unknown as typeof Element.prototype.scrollIntoView;
  });
  afterEach(() => {
    Element.prototype.scrollIntoView = () => {};
  });

  // happy-dom 量不出真实的排版尺寸，这里直接给出滚动区的尺寸。
  function stubScroll({ height = 2000, view = 800 } = {}) {
    scrollHeight = height;
    scrolling = host.querySelector(".chat-scroll") as HTMLElement;
    Object.defineProperty(scrolling, "scrollHeight", { configurable: true, get: () => scrollHeight });
    Object.defineProperty(scrolling, "clientHeight", { configurable: true, get: () => view });
    Object.defineProperty(scrolling, "scrollTop", {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value;
      },
    });
  }

  async function scrollTo(position: number) {
    top = position;
    act(() => scrolling.dispatchEvent(new Event("scroll")));
    // 等 rAF 那一帧跑完。
    await act(async () => new Promise((resolve) => setTimeout(resolve, 40)));
  }

  const latestButton = () => host.querySelector<HTMLButtonElement>(".scroll-latest");

  it("往上翻后浮出按钮，点击后滚到底并收起", async () => {
    render({ initialMessages: answered });
    stubScroll();
    await tick();
    expect(latestButton()).toBeNull();

    await scrollTo(0);
    const button = latestButton();
    expect(button).not.toBeNull();
    expect(button?.getAttribute("aria-label")).toBe("回到最新");

    scrollIntoView.mockClear();
    act(() => button?.click());
    expect(latestButton()).toBeNull();
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "end", behavior: "smooth" });
  });

  it("内容没溢出、或者还贴着底时不出现", async () => {
    render({ initialMessages: answered });
    stubScroll({ height: 800, view: 800 });
    await scrollTo(0);
    expect(latestButton()).toBeNull();

    stubScroll();
    await scrollTo(2000);
    expect(latestButton()).toBeNull();
  });

  it("输入区变高或滚动容器变矮时，贴底的人重新贴住最后一条", async () => {
    const callbacks: ResizeObserverCallback[] = [];
    class FakeResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        callbacks.push(callback);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);

    render({ initialMessages: answered });
    stubScroll();
    expect(callbacks).toHaveLength(1);

    scrollHeight = 2400;
    act(() => callbacks[0]([], {} as unknown as ResizeObserver));
    await tick();
    expect(top).toBe(2400);

    // 用户往上翻后，尺寸再变也不要把他拽回底部。
    await scrollTo(0);
    scrollHeight = 2600;
    act(() => callbacks[0]([], {} as unknown as ResizeObserver));
    await tick();
    expect(top).toBe(0);
  });

  it("打开时指定了要跳的消息，不会先自动贴底把它滚走", async () => {
    render({ initialMessages: answered, scrollToMessageId: "a0" });
    stubScroll();
    await tick();
    expect(top).toBe(0);
  });

  it("只往上翻一点也停止自动贴底，不会在阈值内被反复拉回", async () => {
    const live = liveStream();
    replies.push(live.response);
    render({ initialMessages: answered });
    stubScroll();

    await ask("再问一个");
    await tick();
    live.send({ type: "text-start", id: "t" });
    live.send({ type: "text-delta", id: "t", delta: "第一段" });
    await tick();

    // 距离底部 100px：还没到浮出「回到最新」的阈值，但用户已经不想跟着底部了。
    await scrollTo(1100);
    live.send({ type: "text-delta", id: "t", delta: "，别把我拉回去" });
    await tick();
    expect(top).toBe(1100);
    expect(latestButton()).toBeNull();

    live.send({ type: "text-end", id: "t" });
    live.send({ type: "finish-step" });
    live.send({ type: "finish" });
    live.send("[DONE]");
    await tick();
  });

  it("回答还在生成时往上翻：不再强制贴底，按钮提示有新内容；点完继续贴底", async () => {
    const live = liveStream();
    replies.push(live.response);
    render({ initialMessages: answered });
    stubScroll();

    await ask("再问一个");
    await tick();
    live.send({ type: "text-start", id: "t" });
    live.send({ type: "text-delta", id: "t", delta: "第一段" });
    await tick();

    scrollIntoView.mockClear();
    await scrollTo(0);
    const button = latestButton();
    expect(button).not.toBeNull();

    live.send({ type: "text-delta", id: "t", delta: "，还在写" });
    await tick();
    // 还在流式输出，用户在看看旧内容：不强制滚到底，按钮上的小圆点表示有新内容。
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(host.querySelector(".scroll-latest-dot")).not.toBeNull();
    expect(latestButton()?.textContent).toContain("回到最新");
    expect(latestButton()?.getAttribute("aria-label")).toBe("回到最新，有新内容");

    act(() => latestButton()?.click());
    expect(latestButton()).toBeNull();

    scrollIntoView.mockClear();
    live.send({ type: "text-delta", id: "t", delta: "，又一句" });
    await tick();
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(top).toBe(2000);

    // 收尾，别留下一个没关的流。
    live.send({ type: "text-end", id: "t" });
    live.send({ type: "finish-step" });
    live.send({ type: "finish" });
    live.send("[DONE]");
    await tick();
  });

  it("发送新消息就把按钮收起来、恢复贴底", async () => {
    render({ initialMessages: answered });
    stubScroll();
    await tick();
    await scrollTo(0);
    expect(latestButton()).not.toBeNull();

    await ask("新问题");
    expect(latestButton()).toBeNull();
    await settle(1);
    expect(latestButton()).toBeNull();
  });

  it("换会话重新挂载后从贴底开始", async () => {
    render({ initialMessages: answered });
    stubScroll();
    await tick();
    await scrollTo(0);
    expect(latestButton()).not.toBeNull();

    act(() => root.unmount());
    top = 0;
    root = createRoot(host);
    render({ sessionId: "c2", initialMessages: answered });
    expect(latestButton()).toBeNull();
  });

  it("减弱动态效果时用 auto 滚到底", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    render({ initialMessages: answered });
    stubScroll();
    await tick();
    await scrollTo(0);

    scrollIntoView.mockClear();
    act(() => latestButton()?.click());
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "end", behavior: "auto" });
  });
});

describe("ChatView 的出错重试、断网与追问", () => {
  const answered: UIMessage[] = [
    { id: "u0", role: "user", parts: [{ type: "text", text: "讲讲极限" }] },
    { id: "a0", role: "assistant", parts: [{ type: "text", text: "极限是……" }] },
  ];

  function type(text: string) {
    const field = host.querySelector("textarea") as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    act(() => {
      setter?.call(field, text);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    return field;
  }

  /** 等请求、流和随之而来的渲染都落地（act 里等不到流式更新的提交）。 */
  async function pause() {
    await new Promise((resolve) => setTimeout(resolve, 200));
    await tick();
  }

  function enter(field: HTMLTextAreaElement) {
    act(() => {
      field.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
    });
  }

  it("出错时保留已经写出来的正文，错误条上有「重试」，点了重新生成上一条回答", async () => {
    replies.push(new Response('{"detail":"模型服务出错"}', { status: 500 }));
    render({ initialMessages: answered });
    await ask("再问一个");
    await pause();

    expect(host.textContent).toContain("极限是……");
    expect(host.querySelector(".chat-alert")?.textContent).toContain("模型服务出错");

    // antd 会在两个汉字的按钮中间插一个空格。
    const labels = [...host.querySelectorAll(".chat-alert button")].map((button) =>
      button.textContent?.replace(/\s/g, ""),
    );
    expect(labels).toEqual(expect.arrayContaining(["重试", "关闭"]));
    const retry = [...host.querySelectorAll(".chat-alert button")].find(
      (button) => button.textContent?.replace(/\s/g, "") === "重试",
    ) as HTMLElement;
    act(() => retry.click());
    await pause();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const sent = requests()[1] as unknown as { trigger?: string; messages: UIMessage[] };
    expect(sent.trigger).toBe("regenerate-message");
    expect(sent.messages[sent.messages.length - 1].role).toBe("user");
    // 新的这一轮成功后错误条自己收起来。
    expect(host.querySelector(".chat-alert")).toBeNull();
  });

  it("断网时输入框上方有一行提示，恢复在线后自己消失", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    render({ initialMessages: answered });
    await tick();
    expect(host.querySelector(".chat-offline")?.textContent).toContain("网络已断开");

    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(host.querySelector(".chat-offline")).toBeNull();
    delete (navigator as { onLine?: boolean }).onLine;
  });

  it("生成中在输入框里回车：先停下这一轮，再发出新的提问", async () => {
    const live = liveStream();
    replies.push(live.response);
    render({ initialMessages: answered });
    await ask("第一问");
    await tick();
    expect(host.querySelector(".ant-bubble-loading")).not.toBeNull();

    const field = type("第二问");
    enter(field);
    // 收尾这一轮，stop() 才能等到 completion，新的请求随后发出。
    live.send({ type: "text-end", id: "t" });
    live.send({ type: "finish-step" });
    live.send({ type: "finish" });
    live.send("[DONE]");
    await pause();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const second = requests()[1];
    const last = second.messages[second.messages.length - 1];
    expect(last.role).toBe("user");
    expect(last.parts[0]).toMatchObject({ type: "text", text: "第二问" });
    expect(host.querySelector(".ant-bubble-loading")).toBeNull();
  });

  it("一键追问只挂在最后一条回答下，点了直接发出对应提问", async () => {
    render({ initialMessages: answered, showFollowUps: true });
    await tick();
    const buttons = [...host.querySelectorAll(".follow-up")];
    expect(buttons.map((button) => button.textContent)).toEqual([
      "再讲简单点",
      "举个例子",
      "考我一道题",
    ]);

    act(() => (buttons[1] as HTMLElement).click());
    await settle(1);
    const sent = requests()[0];
    const last = sent.messages[sent.messages.length - 1];
    expect(last.parts[0]).toMatchObject({ type: "text", text: "举一个具体的例子。" });
  });

  it("子会话（不给 onFollowUp）不显示一键追问", async () => {
    render({ initialMessages: answered });
    await tick();
    expect(host.querySelector(".follow-up")).toBeNull();
  });

  it("编辑最后一条提问：截掉它和后面的回答，用改过的文字重发", async () => {
    const messages: UIMessage[] = [
      { id: "u0", role: "user", parts: [{ type: "text", text: "> 引用的原文\n\n原来的问题" }] },
      { id: "a0", role: "assistant", parts: [{ type: "text", text: "原来的回答" }] },
    ];
    render({ initialMessages: messages });
    await tick();

    act(() => (host.querySelector('[aria-label="编辑提问"]') as HTMLElement).click());
    const field = host.querySelector('textarea[aria-label="编辑提问"]') as HTMLTextAreaElement;
    expect(field.value).toBe("原来的问题");
    expect(host.textContent).toContain("引用和图片保持不变");

    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    act(() => {
      setter?.call(field, "换个问法");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() =>
      (
        [...host.querySelectorAll("button")].find(
          (button) => button.textContent === "重新发送",
        ) as HTMLElement
      ).click(),
    );
    await settle(1);

    const sent = requests()[0];
    const last = sent.messages[sent.messages.length - 1];
    expect(last.role).toBe("user");
    expect(last.parts[0]).toMatchObject({ type: "text", text: "> 引用的原文\n\n换个问法" });
    expect(sent.messages).toHaveLength(1);
  });

  it("生成中不给编辑入口", async () => {
    const live = liveStream();
    replies.push(live.response);
    render({ initialMessages: answered });
    await ask("再问一个");
    await tick();
    expect(host.querySelector('[aria-label="编辑提问"]')).toBeNull();

    live.send({ type: "finish-step" });
    live.send({ type: "finish" });
    live.send("[DONE]");
    await tick();
  });
});

describe("ChatView 的「没懂」", () => {
  const answered: UIMessage[] = [
    { id: "u0", role: "user", parts: [{ type: "text", text: "讲讲极限" }] },
    {
      id: "a0",
      role: "assistant",
      parts: [{ type: "text", text: "极限是……\n\n趋近于某个值。" }],
    },
  ];

  /** 选中助手回答里的文字，等操作条浮出来。 */
  async function selectAnswer() {
    await tick();
    const target = host.querySelector('.answer[data-message-id="a0"] .markdown')!;
    const range = document.createRange();
    range.selectNodeContents(target);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 160)));
    return host.querySelector(".selection-toolbar");
  }

  function button(bar: Element, label: string) {
    return [...bar.querySelectorAll("button")].find(
      (item) => item.textContent?.replace(/\s/g, "") === label,
    );
  }

  it("点「没懂」直接把这段发出去，只讲这一段", async () => {
    render({ initialMessages: answered });
    const bar = await selectAnswer();
    expect(bar).not.toBeNull();
    expect(button(bar!, "没懂")).not.toBeUndefined();

    act(() => button(bar!, "没懂")?.click());
    await settle(1);

    expect(lastMessage(requests()[0]).parts[0]).toMatchObject({
      type: "text",
      text: "这段没懂：「极限是…… 趋近于某个值。」\n换个说法讲，只讲这一段，别重讲整段。",
    });
    // 选中文字没有同时进输入框的引用，否则会发两条。
    expect((host.querySelector("textarea") as HTMLTextAreaElement).value).toBe("");
  });

  it("只选中空白时不出现操作条，也不发送", async () => {
    render({
      initialMessages: [
        { id: "u0", role: "user", parts: [{ type: "text", text: "讲讲极限" }] },
        { id: "a0", role: "assistant", parts: [{ type: "text", text: "极限 是 无穷" }] },
      ],
    });
    await tick();

    const walker = document.createTreeWalker(
      host.querySelector('.answer[data-message-id="a0"] .markdown')!,
      NodeFilter.SHOW_TEXT,
    );
    let node = walker.nextNode() as Text | null;
    while (node && !node.data.includes(" 是 ")) node = walker.nextNode() as Text | null;
    expect(node).not.toBeNull();

    const space = node!.data.indexOf(" ");
    const range = document.createRange();
    range.setStart(node!, space);
    range.setEnd(node!, space + 1);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 160)));

    expect(host.querySelector(".selection-toolbar")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
