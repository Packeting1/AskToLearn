// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LearningSummary } from "../hooks/useLearningSummary";
import { NO_CAPABILITIES, type Capabilities } from "../lib/api";
import type { Insights } from "../lib/insights";
import type { LearningTab, LearningView, Note } from "../lib/learning";
import { ProfilePage } from "./ProfilePage";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const CAPABILITIES: Capabilities = { ...NO_CAPABILITIES, learning: true, boardGlance: true };
const SUMMARY: LearningSummary = {
  dueNames: [],
  weakTopics: [],
  dueCount: 0,
  hasConfusion: true,
  needsPlan: false,
  todayPlan: null,
  goal: "清华 计算机",
  examDaysLeft: 40,
};

const view = (): LearningView => ({
  due: [],
  weak: [],
  recent: [],
  stats: { attempts: 9, correct: 5, concepts: 3 },
  profile: [
    { key: "goal", label: "目标院校与专业", value: "清华 计算机", updated_at: "x" },
    { key: "stage", label: "当前阶段", value: "强化", updated_at: "x" },
    { key: "subjects", label: "考试科目", value: "数学二、英语二", updated_at: "x" },
    { key: "style", label: "偏好的讲法", value: null, updated_at: null },
  ],
  exam_days_left: 40,
});

const INSIGHTS: Insights = {
  days: [
    { date: "2026-11-30", attempts: 2, correct: 1 },
    { date: "2026-12-01", attempts: 3, correct: 2 },
    { date: "2026-12-02", attempts: 4, correct: 3 },
  ],
  active_days: 3,
  streak_days: 2,
  attempts_30d: 9,
  correct_30d: 6,
  avg_elapsed_ms: 45_000,
  weakest: [{ concept: "极限", attempts: 3, correct: 1 }],
  slowest: [{ concept: "级数", attempts: 2, avg_elapsed_ms: 120_000 }],
  mistakes_open: 2,
  mistakes_total: 3,
};

let notes: Note[];
let insightsStatus: number;
let analysis: { text: string; created_at: string } | null;
let analysisPostStatus: number;
let calls: { method: string; url: string; body?: unknown }[];
let roots: Root[];

function stubBackend() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input)).pathname;
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ method, url, body });
      if (url === "/learning") return Response.json(view());
      if (url === "/memory" && method === "GET") return Response.json({ notes });
      if (url === "/learning/insights") {
        return insightsStatus === 200
          ? Response.json(INSIGHTS)
          : new Response(JSON.stringify({ detail: "no" }), { status: insightsStatus });
      }
      if (url === "/learning/analysis" && method === "GET") return Response.json({ analysis });
      if (url === "/learning/analysis" && method === "POST") {
        if (analysisPostStatus !== 200) {
          return new Response(JSON.stringify({ detail: "不行" }), { status: analysisPostStatus });
        }
        analysis = { text: "### 现状\n数学二的极限还要练", created_at: "2026-12-02T06:00:00Z" };
        return Response.json({ analysis });
      }
      return new Response(null, { status: 204 });
    }),
  );
}

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const text = () => document.body.textContent ?? "";
const byLabel = (label: string) => document.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.replace(/\s/g, "") === label,
  );
const confirm = () =>
  act(() => {
    const buttons = document.querySelectorAll<HTMLElement>(".ant-popconfirm .ant-btn-primary");
    buttons[buttons.length - 1]?.click();
  });

async function mount(
  handlers: {
    focus?: "memory";
    onClose?: () => void;
    onOpenLearning?: (tab: LearningTab) => void;
    onOpenNotebook?: () => void;
    onOpenAnswers?: () => void;
    onOpenExams?: () => void;
    survey?: { status: "none" | "partial" | "done"; updatedAt: string | null; onOpen: () => void };
    onChanged?: () => void;
    capabilities?: Capabilities;
  } = {},
) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => {
    root.render(
      <AntApp>
        <ProfilePage
          capabilities={handlers.capabilities ?? CAPABILITIES}
          summary={SUMMARY}
          focus={handlers.focus}
          survey={handlers.survey}
          onClose={handlers.onClose ?? (() => {})}
          onOpenLearning={handlers.onOpenLearning ?? (() => {})}
          onOpenNotebook={handlers.onOpenNotebook ?? (() => {})}
          onOpenAnswers={handlers.onOpenAnswers}
          onOpenExams={handlers.onOpenExams}
          onChanged={handlers.onChanged ?? (() => {})}
        />
      </AntApp>,
    );
  });
  await flush();
}

beforeEach(() => {
  roots = [];
  calls = [];
  insightsStatus = 200;
  analysisPostStatus = 200;
  analysis = null;
  notes = [
    { id: 1, text: "常漏负号", created_at: "", kind: "habit" },
    { id: 2, text: "不懂等价无穷小", created_at: "", kind: "confusion" },
  ];
  stubBackend();
});

afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()));
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("个人资料页的头卡和画像", () => {
  it("头部显示目标、倒计时和阶段，画像一行一项", async () => {
    await mount();
    const hero = document.querySelector(".profile-hero");
    expect(hero?.textContent).toContain("清华 计算机");
    expect(hero?.textContent).toContain("距考试还有 40 天");
    expect(hero?.textContent).toContain("强化 · 数学二、英语二");
    expect(byLabel("编辑目标院校与专业")?.textContent).toBe("清华 计算机");
    expect(byLabel("编辑偏好的讲法")?.textContent).toBe("还不知道");
  });

  it("点画像一项可以编辑，失焦保存发 PUT", async () => {
    await mount();
    act(() => byLabel("编辑偏好的讲法")?.click());
    const input = byLabel("偏好的讲法") as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "先讲例子");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => input.blur());
    await flush();
    expect(calls).toContainEqual({
      method: "PUT",
      url: "/learning/profile/style",
      body: { value: "先讲例子" },
    });
  });

  it("后端没开记忆时给出说明，不去请求学习数据", async () => {
    await mount({ capabilities: { ...NO_CAPABILITIES } });
    expect(text()).toContain("后端没有开启长期记忆");
    expect(calls.some((call) => call.url === "/learning")).toBe(false);
  });
});

describe("个人资料页的记忆", () => {
  it("笔记按种类筛选", async () => {
    await mount();
    expect(text()).toContain("常漏负号");
    expect(text()).toContain("不懂等价无穷小");

    const chip = [...document.querySelectorAll<HTMLElement>(".ant-segmented-item-label")].find(
      (item) => item.textContent === "卡点",
    );
    act(() => chip?.click());
    await flush();
    expect(text()).toContain("不懂等价无穷小");
    expect(text()).not.toContain("常漏负号");
  });

  it("可以改、改分类、删、加、清空", async () => {
    await mount();

    act(() => byLabel("编辑笔记：常漏负号")?.click());
    const input = byLabel("笔记：常漏负号") as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "常漏负号和括号");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => input.blur());
    await flush();
    expect(calls).toContainEqual({ method: "PATCH", url: "/memory/1", body: { text: "常漏负号和括号" } });

    const select = byLabel("分类：常漏负号")?.closest(".ant-select");
    act(() => void select?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    const option = [...document.querySelectorAll<HTMLElement>(".ant-select-item-option")].find(
      (item) => item.textContent === "卡点",
    );
    act(() => option?.click());
    await flush();
    expect(calls).toContainEqual({
      method: "PATCH",
      url: "/memory/1",
      body: { text: "常漏负号", kind: "confusion" },
    });

    act(() => byLabel("删除笔记：不懂等价无穷小")?.click());
    await flush();
    confirm();
    await flush();
    expect(calls).toContainEqual({ method: "DELETE", url: "/memory/2", body: undefined });

    const draft = byLabel("新笔记") as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(draft, "想多做真题");
      draft.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => document.querySelector<HTMLElement>(".note-add button")?.click());
    await flush();
    expect(calls).toContainEqual({ method: "POST", url: "/memory", body: { text: "想多做真题", kind: "other" } });

    act(() => button("清空全部")?.click());
    await flush();
    confirm();
    await flush();
    expect(calls).toContainEqual({ method: "DELETE", url: "/memory", body: undefined });
  });

  it("改完通知外面刷新侧栏摘要", async () => {
    const onChanged = vi.fn();
    await mount({ onChanged });
    act(() => byLabel("删除笔记：常漏负号")?.click());
    await flush();
    confirm();
    await flush();
    expect(onChanged).toHaveBeenCalled();
  });
});

describe("个人资料页的学习分析", () => {
  it("显示最近 30 天的数字、薄弱和花时间的知识点", async () => {
    await mount();
    expect(text()).toContain("连续天数");
    expect(text()).toContain("3/30");
    expect(text()).toContain("67%");
    expect(text()).toContain("45 秒");
    expect(text()).toContain("极限");
    expect(text()).toContain("33% · 3 题");
    expect(text()).toContain("2 分 0 秒");
    expect(document.querySelectorAll(".insight-column")).toHaveLength(3);
  });

  it("让 AI 分析：POST 之后显示 Markdown 和生成时间", async () => {
    await mount();
    expect(text()).not.toContain("数学二的极限还要练");
    act(() => button("让AI分析一下我")?.click());
    await flush();
    await vi.waitFor(() => expect(text()).toContain("数学二的极限还要练"));
    expect(calls).toContainEqual({ method: "POST", url: "/learning/analysis", body: undefined });
    expect(document.querySelector(".analysis-text")).not.toBeNull();
    expect(button("重新分析")).toBeDefined();
  });

  it("409 / 429 / 503 都给人话提示", async () => {
    for (const [status, hint] of [
      [409, "还没有足够的数据"],
      [429, "刚分析过"],
      [503, "现在没空分析"],
    ] as const) {
      analysisPostStatus = status;
      await mount();
      act(() => button("让AI分析一下我")?.click());
      await flush();
      expect(text()).toContain(hint);
    }
  });

  it("旧后端没有分析接口时降级成一句说明", async () => {
    insightsStatus = 404;
    await mount();
    expect(text()).toContain("这个后端还没有学习分析接口");
    expect(button("让AI分析一下我")).toBeUndefined();
  });

  it("问卷比分析新时提醒重新分析", async () => {
    analysis = { text: "旧的结论", created_at: "2026-12-01T00:00:00+00:00" };
    await mount({
      survey: { status: "done", updatedAt: "2026-12-02T00:00:00+00:00", onOpen: () => {} },
    });
    expect(text()).toContain("问卷有更新，建议重新分析一次。");
  });
});

describe("个人资料页的复查回看", () => {
  it("错题本和笔记本各开对应的面板", async () => {
    const onOpenLearning = vi.fn();
    const onOpenNotebook = vi.fn();
    await mount({ onOpenLearning, onOpenNotebook });

    const book = [...document.querySelectorAll<HTMLButtonElement>("button.settings-row")].find(
      (row) => row.textContent?.includes("错题本"),
    );
    act(() => book?.click());
    expect(onOpenLearning).toHaveBeenCalledWith("mistakes");

    const notebook = [...document.querySelectorAll<HTMLButtonElement>("button.settings-row")].find(
      (row) => row.textContent?.includes("笔记本"),
    );
    act(() => notebook?.click());
    expect(onOpenNotebook).toHaveBeenCalledTimes(1);
  });

  it("答题记录、试卷历史和调查问卷各有入口", async () => {
    const onOpenAnswers = vi.fn();
    const onOpenExams = vi.fn();
    const onOpenSurvey = vi.fn();
    await mount({
      onOpenAnswers,
      onOpenExams,
      survey: { status: "partial", updatedAt: null, onOpen: onOpenSurvey },
    });
    const row = (label: string) =>
      [...document.querySelectorAll<HTMLButtonElement>("button.settings-row")].find((item) =>
        item.textContent?.includes(label),
      );

    act(() => row("答题记录")?.click());
    expect(onOpenAnswers).toHaveBeenCalledTimes(1);
    act(() => row("试卷历史")?.click());
    expect(onOpenExams).toHaveBeenCalledTimes(1);

    expect(text()).toContain("填了一部分");
    act(() => row("个人调查问卷")?.click());
    expect(onOpenSurvey).toHaveBeenCalledTimes(1);
  });
});

describe("个人资料页的入口", () => {
  it("从侧栏进来时关闭按钮在左上角，右上角不再放设置图标", async () => {
    const onClose = vi.fn();
    await mount({ onClose });
    const head = document.querySelector(".sheet-head");
    const close = head?.querySelector<HTMLButtonElement>('button[aria-label="关闭"]');
    expect(close).not.toBeNull();
    expect(head?.firstElementChild?.contains(close ?? null)).toBe(true);
    expect(head?.querySelector('button[aria-label="设置"]')).toBeNull();

    act(() => close?.click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
