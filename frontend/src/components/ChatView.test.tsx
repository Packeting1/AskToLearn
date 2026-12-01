// @vitest-environment happy-dom
import type { UIMessageChunk } from "ai";
import { StrictMode, act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NO_CAPABILITIES } from "../lib/api";
import { ChatView } from "./ChatView";

const sent = vi.hoisted(() => [] as unknown[][]);

vi.mock("../lib/chat", () => ({
  thinkingOptions: () => undefined,
  transport: {
    sendMessages: ({ messages }: { messages: unknown[] }) => {
      sent.push(messages);
      return Promise.resolve(
        new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: "start" });
            controller.enqueue({ type: "finish" });
            controller.close();
          },
        }),
      );
    },
    reconnectToStream: () => Promise.resolve(null),
  },
}));

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

beforeEach(() => {
  sent.length = 0;
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => {
  document.body.replaceChildren();
});

function mount(props: { autoSend?: string; starters?: { label: string; text: string }[] }) {
  const container = document.createElement("div");
  document.body.append(container);
  act(() => {
    createRoot(container).render(
      <StrictMode>
        <ChatView
          sessionId="s1"
          initialMessages={[]}
          capabilities={NO_CAPABILITIES}
          autoRead={false}
          speechRate={1}
          sendShortcut="enter"
          showThinking
          thinking="default"
          onThinking={() => {}}
          onPersist={() => {}}
          {...props}
        />
      </StrictMode>,
    );
  });
  return container;
}

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

const userTexts = () =>
  sent.map((messages) =>
    JSON.stringify((messages[messages.length - 1] as { parts: { text?: string }[] }).parts[0].text),
  );

describe("ChatView", () => {
  it("autoSend 在 StrictMode 下也只发一次，发的是那段文字", async () => {
    mount({ autoSend: "复习一下" });
    await settle();
    expect(userTexts()).toEqual(['"复习一下"']);
  });

  it("没有 autoSend 就什么都不发", async () => {
    mount({});
    await settle();
    expect(sent).toHaveLength(0);
  });

  it("点欢迎页的起手按钮等于发送对应文字", async () => {
    const container = mount({ starters: [{ label: "考我一道题", text: "考我一道题。" }] });
    const button = [...container.querySelectorAll("button")].find((b) => b.textContent === "考我一道题");
    act(() => button?.click());
    await settle();
    expect(userTexts()).toEqual(['"考我一道题。"']);
  });
});
