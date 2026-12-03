// @vitest-environment happy-dom
import { ConfigProvider } from "antd";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Note } from "../../lib/learning";
import { MemoryManager } from "./MemoryManager";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const NOTE: Note = {
  id: 7,
  text: "做题时容易跳过单位换算",
  kind: "habit",
  created_at: "2026-12-01T00:00:00+00:00",
};

let host: HTMLElement;
let root: Root;

function mount(change: (action: () => Promise<unknown>) => Promise<void>) {
  act(() =>
    root.render(
      // happy-dom 不会等 antd 的弹层动画，测试里直接关掉。
      <ConfigProvider theme={{ token: { motion: false } }}>
        <MemoryManager notes={[NOTE]} change={change} />
      </ConfigProvider>,
    ),
  );
}

function buttonByText(text: string) {
  return [...document.querySelectorAll<HTMLButtonElement>(".ant-popover button")].find(
    (element) => element.textContent?.replace(/\s/g, "") === text,
  );
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.replaceChildren();
});

describe("AI 的记忆", () => {
  it("删除前先确认；请求没回来时删除按钮转圈且不能重复点", async () => {
    let finish!: () => void;
    const change = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    mount(change);

    const remove = document.querySelector<HTMLButtonElement>('[aria-label="删除笔记：做题时容易跳过单位换算"]');
    act(() => remove?.click());
    act(() => buttonByText("删除")?.click());

    expect(change).toHaveBeenCalledTimes(1);
    expect(
      document.querySelector<HTMLButtonElement>(
        '[aria-label="删除笔记：做题时容易跳过单位换算"]',
      )?.className,
    ).toContain("ant-btn-loading");

    act(() => remove?.click());
    expect(change).toHaveBeenCalledTimes(1);

    await act(async () => {
      finish();
      await Promise.resolve();
    });
    expect(
      document.querySelector<HTMLButtonElement>(
        '[aria-label="删除笔记：做题时容易跳过单位换算"]',
      )?.className,
    ).not.toContain("ant-btn-loading");
  });
});
