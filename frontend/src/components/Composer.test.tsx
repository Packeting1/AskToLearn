// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Composer } from "./Composer";
import { NO_CAPABILITIES } from "../lib/api";
import { loadDraft, saveDraft } from "../lib/drafts";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const CAPABILITIES = { ...NO_CAPABILITIES, vision: true, tts: true, thinking: true };

let root: Root | undefined;
let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  localStorage.clear();
  vi.useRealTimers();
});

function draw(props: Partial<Parameters<typeof Composer>[0]> = {}) {
  const onSend = vi.fn();
  act(() => {
    root?.render(
      <Composer
        busy={false}
        capabilities={CAPABILITIES}
        sendShortcut="enter"
        thinking="default"
        onThinkingChange={() => {}}
        detail="standard"
        onDetailChange={() => {}}
        onQuoteChange={() => {}}
        onSend={onSend}
        onStop={() => {}}
        onVoiceStart={() => {}}
        {...props}
      />,
    );
  });
  return { onSend };
}

const textarea = () => container.querySelector<HTMLTextAreaElement>("textarea")!;
const sendButton = () =>
  container.querySelector<HTMLButtonElement>('button[aria-label="发送"]');

async function type(value: string) {
  const input = textarea();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("Composer 的状态提示", () => {
  it("画板没有内容时给一句失败提示，并在读屏里作为状态播报", async () => {
    draw({ onQuoteBoard: async () => undefined });
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="画板"]')!;
    await act(async () => {
      button.click();
      await Promise.resolve();
    });

    const status = container.querySelector('[role="status"]');
    expect(status?.textContent).toBe("画板里还没有内容");
  });
});

describe("Composer 的草稿", () => {
  it("没传 draftKey 时不存草稿", async () => {
    draw();
    await type("随手一问");
    await act(async () => {});
    expect(localStorage.getItem("asktolearn.drafts")).toBeNull();
  });

  it("打字后按会话存下来，重新打开同一会话时填回输入框", async () => {
    draw({ draftKey: "conv-1" });
    await type("泰勒公式怎么展开");
    // 写入是防抖的（500ms），等它落盘。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 700));
    });
    expect(loadDraft("conv-1")).toBe("泰勒公式怎么展开");

    act(() => root?.unmount());
    container.replaceChildren();
    root = createRoot(container);
    draw({ draftKey: "conv-1" });
    expect(textarea().value).toBe("泰勒公式怎么展开");
  });

  it("不同会话的草稿互不影响", async () => {
    saveDraft("conv-2", "另一条会话的草稿");
    draw({ draftKey: "conv-1" });
    expect(textarea().value).toBe("");
    act(() => root?.unmount());
    container.replaceChildren();
    root = createRoot(container);
    draw({ draftKey: "conv-2" });
    expect(textarea().value).toBe("另一条会话的草稿");
  });

  it("发出去之后草稿清空", async () => {
    draw({ draftKey: "conv-1" });
    await type("发出去的问题");
    await act(async () => sendButton()?.click());
    expect(loadDraft("conv-1")).toBe("");
    expect(textarea().value).toBe("");
  });

  it("预填的文字优先于草稿，也不会被存成草稿", async () => {
    saveDraft("conv-1", "旧草稿");
    draw({ draftKey: "conv-1", prefill: { id: 1, text: "帮我看看这道题", files: [] } });
    expect(textarea().value).toBe("帮我看看这道题");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 700));
    });
    expect(loadDraft("conv-1")).toBe("旧草稿");
  });
});
