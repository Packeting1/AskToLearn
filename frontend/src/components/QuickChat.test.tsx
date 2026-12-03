// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NO_CAPABILITIES } from "../lib/api";
import { QuickChat } from "./QuickChat";

// 浮窗的排版、拖动、最小化都能单独验；对话本身（ChatView）会发请求，这里换成一句标记。
vi.mock("./ChatView", () => ({
  ChatView: ({ sessionId, autoSend }: { sessionId: string; autoSend?: string }) => (
    <div className="stub-chat" data-session={sessionId}>
      {autoSend}
    </div>
  ),
}));

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const containers: HTMLElement[] = [];

afterEach(() => {
  containers.splice(0).forEach((container) => container.remove());
  document.body.innerHTML = "";
});

const PROMPT = [
  "这道题我做错了。",
  "求 $\\lim_{x \\to 0} \\frac{\\sin x}{x}$ 的值。",
  "我的作答：0",
  "正确答案：1",
  "请讲讲错在哪。",
].join("\n\n");

async function render(props: { prompt?: string; onClose?: () => void } = {}) {
  const container = document.createElement("div");
  document.body.append(container);
  containers.push(container);
  const onClose = props.onClose ?? vi.fn();
  await act(async () => {
    createRoot(container).render(
      <QuickChat
        sessionId="quick-1"
        prompt={props.prompt ?? PROMPT}
        capabilities={NO_CAPABILITIES}
        autoRead={false}
        speechRate={1}
        sendShortcut="enter"
        showThinking={false}
        thinking="default"
        onThinking={() => {}}
        detail="standard"
        onDetail={() => {}}
        onClose={onClose}
        onFullscreen={() => {}}
      />,
    );
  });
  return { onClose };
}

const panel = () => document.body.querySelector<HTMLElement>(".quick-chat");

describe("QuickChat", () => {
  it("顶部露出这次提问围绕的题目，默认折两行，可以展开和收起", async () => {
    await render();
    const context = () => document.body.querySelector<HTMLElement>(".quick-chat-context");
    const fold = () => document.body.querySelector<HTMLElement>(".quick-chat-fold");

    expect(context()).not.toBeNull();
    expect(context()?.textContent).toContain("我的作答：0");
    expect(context()?.textContent).not.toContain("这道题我做错了");
    expect(fold()?.getAttribute("aria-expanded")).toBe("false");

    await act(async () => fold()?.click());
    expect(context()?.classList.contains("is-open")).toBe(true);
    expect(fold()?.getAttribute("aria-expanded")).toBe("true");
    expect(fold()?.textContent).toContain("收起题目");

    await act(async () => fold()?.click());
    expect(context()?.classList.contains("is-open")).toBe(false);
  });

  it("自由提问没有可折叠的材料，就不显示那张卡", async () => {
    await render({ prompt: "讲讲泰勒公式" });
    expect(document.body.querySelector(".quick-chat-context")).toBeNull();
  });

  it("最小化只把窗藏起来：对话还挂着，胶囊点一下恢复", async () => {
    await render();
    const chat = () => document.body.querySelector(".stub-chat");

    expect(chat()).not.toBeNull();
    await act(async () =>
      document.body.querySelector<HTMLElement>('[aria-label="最小化快捷提问"]')?.click(),
    );

    expect(document.body.querySelector(".quick-chat-layer")?.classList.contains("is-minimized")).toBe(
      true,
    );
    expect(chat()).not.toBeNull();

    await act(async () => document.body.querySelector<HTMLElement>(".quick-chat-pill")?.click());
    expect(document.body.querySelector(".quick-chat-layer")?.classList.contains("is-minimized")).toBe(
      false,
    );
    expect(document.body.querySelector(".quick-chat-pill")).toBeNull();
  });

  it("拖标题栏跟手改 transform，对话不重挂载", async () => {
    await render();
    const layer = document.body.querySelector<HTMLElement>(".quick-chat-layer");
    const head = document.body.querySelector<HTMLElement>(".quick-chat-head");
    const pointer = (type: string, clientX: number, clientY: number) =>
      new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: "touch", clientX, clientY });

    await act(async () => {
      head?.dispatchEvent(pointer("pointerdown", 10, 10));
      head?.dispatchEvent(pointer("pointermove", 40, 30));
    });

    expect(layer?.style.transform).toBe("translate(30px, 20px)");
    expect(layer?.classList.contains("is-dragging")).toBe(true);
    expect(document.body.querySelector(".stub-chat")).not.toBeNull();

    await act(async () => {
      head?.dispatchEvent(pointer("pointerup", 40, 30));
    });
    expect(layer?.classList.contains("is-dragging")).toBe(false);
  });

  it("点关闭先播退场，动画走完再卸掉；减弱动态效果下立刻卸", async () => {
    vi.useFakeTimers();
    const { onClose } = await render();

    await act(async () => document.body.querySelector<HTMLElement>('[aria-label="关闭快捷提问"]')?.click());
    expect(panel()?.classList.contains("is-leaving")).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => vi.advanceTimersByTime(300));
    expect(onClose).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
});
