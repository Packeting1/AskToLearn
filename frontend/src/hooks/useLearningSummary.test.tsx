// @vitest-environment happy-dom
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { localDate } from "../lib/plan";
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

function backend(
  dueNames: string[],
  kinds: string[],
  opts: {
    exam?: boolean;
    plan?: number;
    items?: unknown[];
    dueTotal?: number;
    goal?: string;
    days?: number;
    weak?: string[];
  } = {},
) {
  fetchMock.mockImplementation(async (input: string) => {
    const url = String(input);
    if (url.endsWith("/learning")) {
      const profile = [
        { key: "exam_date", value: opts.exam ? "2027-12-20" : null },
        { key: "goal", value: opts.goal ?? null },
      ];
      return Response.json({
        due: dueNames.map((display) => ({ display })),
        weak: (opts.weak ?? []).map((display) => ({ display })),
        due_total: opts.dueTotal,
        profile,
        exam_days_left: opts.days ?? null,
      });
    }
    if (url.includes("/plan")) {
      return Response.json({
        items: opts.items ?? Array(opts.plan ?? 0).fill({}),
        today: localDate(),
      });
    }
    return Response.json({ notes: kinds.map((kind) => ({ kind })) });
  });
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
    expect(latest.summary).toEqual({
      dueNames: ["A", "B"],
      weakTopics: [],
      dueCount: 2,
      hasConfusion: true,
      needsPlan: false,
      todayPlan: null,
      goal: null,
      examDaysLeft: null,
    });

    backend(["A"], ["habit"]);
    act(() => void window.dispatchEvent(new Event("focus")));
    await flush();
    expect(latest.summary).toEqual({
      dueNames: ["A"],
      weakTopics: [],
      dueCount: 1,
      hasConfusion: false,
      needsPlan: false,
      todayPlan: null,
      goal: null,
      examDaysLeft: null,
    });

    backend([], []);
    act(() => latest.refresh());
    await flush();
    expect(latest.summary.dueNames).toEqual([]);
  });

  it("今天有日计划或逾期项时，给欢迎页一张卡的摘要", async () => {
    const today = localDate();
    const yesterday = localDate(new Date(Date.now() - 86_400_000));
    backend([], [], {
      items: [
        { id: 1, day: today, text: "刷 20 道极限", done: false, progress: 40 },
        { id: 2, day: yesterday, text: "背单词", done: false },
        { id: 3, day: today, text: "复盘错题", done: true, progress: 100 },
      ],
    });
    mount(true);
    await flush();

    expect(latest.summary.todayPlan).toEqual({
      total: 3,
      done: 1,
      overdue: 1,
      items: [
        { id: 2, text: "背单词", done: false, progress: 0 },
        { id: 1, text: "刷 20 道极限", done: false, progress: 40 },
      ],
    });
  });

  it("后端不可用时静默回到空，不抛错", async () => {
    backend(["A"], []);
    mount(true);
    await flush();
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    act(() => latest.refresh());
    await flush();
    expect(latest.summary).toEqual({
      dueNames: [],
      weakTopics: [],
      dueCount: 0,
      hasConfusion: false,
      needsPlan: false,
      todayPlan: null,
      goal: null,
      examDaysLeft: null,
    });
  });

  it("画像里的目标和倒计时给侧栏和个人资料卡用", async () => {
    backend([], [], { goal: "  清华 计算机  ", days: 40 });
    mount(true);
    await flush();
    expect(latest.summary).toMatchObject({ goal: "清华 计算机", examDaysLeft: 40 });
  });

  it("到期数用后端给的总数，名字仍只有列表里的几个", async () => {
    backend(["A", "B"], [], { dueTotal: 57 });
    mount(true);
    await flush();
    expect(latest.summary).toMatchObject({ dueNames: ["A", "B"], dueCount: 57 });
  });

  it("薄弱考点最多取 5 个，给模型和今日简报用", async () => {
    backend([], [], { weak: ["一", "二", "三", "四", "五", "六"] });
    mount(true);
    await flush();
    expect(latest.summary.weakTopics).toEqual(["一", "二", "三", "四", "五"]);
  });

  it("有考试日期且计划为空才需要制定计划", async () => {
    backend([], [], { exam: true });
    mount(true);
    await flush();
    expect(latest.summary.needsPlan).toBe(true);

    backend([], [], { exam: true, plan: 2 });
    act(() => latest.refresh());
    await flush();
    expect(latest.summary.needsPlan).toBe(false);

    backend([], [], { exam: false });
    act(() => latest.refresh());
    await flush();
    expect(latest.summary.needsPlan).toBe(false);
  });

  it("没开记忆时不发任何请求", async () => {
    mount(false);
    act(() => latest.refresh());
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
