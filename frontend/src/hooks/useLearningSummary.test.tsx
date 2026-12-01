// @vitest-environment happy-dom
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type LearningSummary, useLearningSummary } from "./useLearningSummary";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const config = { baseUrl: "http://x", token: "" };
let fetchMock: ReturnType<typeof vi.fn>;
let latest: { summary: LearningSummary; refresh: () => void };

function Probe({ enabled }: { enabled: boolean }) {
  const value = useLearningSummary(enabled, config);
  useEffect(() => {
    latest = value;
  });
  return null;
}

function mount(enabled: boolean) {
  const container = document.createElement("div");
  document.body.append(container);
  act(() => createRoot(container).render(<Probe enabled={enabled} />));
}

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

function backend(dueNames: string[], kinds: string[], dueTotal?: number) {
  fetchMock.mockImplementation(async (input: string) =>
    String(input).endsWith("/learning")
      ? Response.json({ due: dueNames.map((display) => ({ display })), due_total: dueTotal })
      : Response.json({ notes: kinds.map((kind) => ({ kind })) }),
  );
}

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("useLearningSummary", () => {
  it("取到期知识点和是否有卡点笔记；窗口重新聚焦、手动 refresh 时重取", async () => {
    backend(["A", "B"], ["habit", "confusion"]);
    mount(true);
    await flush();
    expect(latest.summary).toEqual({ dueNames: ["A", "B"], dueCount: 2, hasConfusion: true });

    backend(["A"], ["habit"]);
    act(() => void window.dispatchEvent(new Event("focus")));
    await flush();
    expect(latest.summary).toEqual({ dueNames: ["A"], dueCount: 1, hasConfusion: false });

    backend([], []);
    act(() => latest.refresh());
    await flush();
    expect(latest.summary.dueNames).toEqual([]);
  });

  it("后端不可用时静默回到空，不抛错", async () => {
    backend(["A"], []);
    mount(true);
    await flush();
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    act(() => latest.refresh());
    await flush();
    expect(latest.summary).toEqual({ dueNames: [], dueCount: 0, hasConfusion: false });
  });

  it("到期数用后端给的总数，名字仍只有列表里的几个", async () => {
    backend(["A", "B"], [], 57);
    mount(true);
    await flush();
    expect(latest.summary).toMatchObject({ dueNames: ["A", "B"], dueCount: 57 });
  });

  it("没开记忆时不发任何请求", async () => {
    mount(false);
    act(() => latest.refresh());
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
