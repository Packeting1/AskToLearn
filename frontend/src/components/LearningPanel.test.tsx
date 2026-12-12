// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Concept, LearningTab, LearningView } from "../lib/learning";
import type { DrillSeed } from "../lib/drills";
import { PLAN_PROMPT } from "../lib/learning";
import type { Mistake, MistakeList } from "../lib/mistakes";
import type { PlanView } from "../lib/plan";
import { REPLAN_PROMPT } from "../lib/plan";
import { LearningPanel } from "./LearningPanel";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

function concept(name: string, over: Partial<Concept> = {}): Concept {
  return {
    name,
    display: name,
    attempts: 4,
    correct: 3,
    streak: 1,
    last_at: "2026-12-01T08:00:00+00:00",
    due_at: "2099-01-01T08:00:00+00:00",
    stability: 3,
    retrievability: 0.82,
    ...over,
  };
}

const PROFILE = [
  { key: "goal", label: "目标院校与专业", value: null, updated_at: null },
  { key: "stage", label: "当前阶段", value: "强化", updated_at: "x" },
];

let view: LearningView;
let mistakes: MistakeList;
let plan: PlanView;
let calls: { method: string; url: string; body?: unknown }[];
let failNext: string | undefined;

function stubBackend() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input)).pathname;
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ method, url, body });
      if (failNext && method !== "GET") {
        const detail = failNext;
        failNext = undefined;
        return new Response(JSON.stringify({ detail }), { status: 422 });
      }
      if (method === "GET" && url === "/learning") return Response.json(view);
      if (method === "GET" && url === "/learning/drills/focus") return Response.json({
        resume: { id: "older", topic: "积分", reflect: true, number: 2, demo: false },
        retry: [{ topic: "微分", reason: "猜对了" }],
      });
      if (method === "GET" && url === "/learning/mistakes") return Response.json(mistakes);
      if (method === "GET" && url === "/plan") return Response.json(plan);
      if (method === "POST" && url.endsWith("/answer")) {
        return Response.json({ correct: body.choice === 1 });
      }
      return new Response(null, { status: 204 });
    }),
  );
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

interface Handlers {
  onPractice?: (seed: DrillSeed) => void;
  onReview?: (names: string[]) => void;
  onAsk?: (text: string) => void;
  onChanged?: () => void;
  onOpenProfile?: () => void;
  onTabChange?: (tab: LearningTab) => void;
  tab?: LearningTab;
}

/** 页签由外面拿着（App 要能指定落在哪一页），所以测试里也得跟着换。 */
function Harness({ handlers }: { handlers: Handlers }) {
  const [tab, setTab] = useState<LearningTab>(handlers.tab ?? "learning");
  return (
    <LearningPanel
      open
      tab={tab}
      onTabChange={(next) => {
        setTab(next);
        handlers.onTabChange?.(next);
      }}
      onClose={() => {}}
      onReview={handlers.onReview ?? (() => {})}
      onPractice={handlers.onPractice}
      onAsk={handlers.onAsk ?? (() => {})}
      onOpenProfile={handlers.onOpenProfile ?? (() => {})}
      onChanged={handlers.onChanged ?? (() => {})}
    />
  );
}

async function mount(handlers: Handlers = {}) {
  const container = document.createElement("div");
  document.body.append(container);
  act(() => {
    createRoot(container).render(
      <AntApp>
        <Harness handlers={handlers} />
      </AntApp>,
    );
  });
  await flush();
}

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const byLabel = (label: string) => $(`[aria-label="${label}"]`);
// 关掉的气泡确认框还留在 DOM 里，点最后打开的那个。
const confirm = () =>
  act(() => {
    const buttons = document.querySelectorAll<HTMLElement>(".ant-popconfirm .ant-btn-primary");
    buttons[buttons.length - 1]?.click();
  });
const textOfBody = () => document.body.textContent ?? "";
const openTab = async (label: string) => {
  const tab = [...document.querySelectorAll<HTMLElement>(".ant-tabs-tab")].find((t) =>
    t.textContent?.startsWith(label),
  );
  act(() => tab?.click());
  await flush();
};
const typeInto = (input: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const buttonByText = (text: string) =>
  [...document.querySelectorAll<HTMLElement>(".ant-tabs-content-active button")].find((b) => b.textContent?.replace(/\s/g, "") === text.replace(/\s/g, ""));

function mistake(id: string, over: Partial<Mistake> = {}): Mistake {
  return {
    id,
    concept: "极限",
    question: `题目 ${id}`,
    options: ["零", "一", "二"],
    answer: 1,
    choice: 0,
    explanation: "因为一",
    at: "2026-12-01T08:00:00+00:00",
    resolved_at: null,
    ...over,
  };
}

beforeEach(() => {
  calls = [];
  failNext = undefined;
  view = {
    due: [concept("洛必达法则", { due_at: "2020-01-01T00:00:00+00:00" })],
    weak: [concept("泰勒公式", { attempts: 5, correct: 1 })],
    recent: [concept("泰勒公式"), concept("极限的定义")],
    stats: { attempts: 9, correct: 5, concepts: 3 },
    profile: PROFILE,
    exam_days_left: 25,
  };
  mistakes = {
    mistakes: [mistake("m1"), mistake("m2", { concept: "导数" }), mistake("m3", { resolved_at: "2026-12-02T00:00:00Z" })],
    open_total: 2,
  };
  plan = {
    today: "2026-12-03",
    exam_days_left: 40,
    items: [
      {
        id: 1,
        day: "2026-12-02",
        text: "背单词",
        done: false,
        created_at: "",
        scope: "day",
        month: null,
        progress: 0,
        evaluation: "",
        suggestion: "",
        updated_at: "",
      },
      {
        id: 2,
        day: "2026-12-03",
        text: "做真题",
        done: false,
        created_at: "",
        scope: "day",
        month: null,
        progress: 0,
        evaluation: "正确率还行",
        suggestion: "明天补线代",
        updated_at: "",
      },
      {
        id: 3,
        day: "2026-12-05",
        text: "复习线代",
        done: false,
        created_at: "",
        scope: "day",
        month: null,
        progress: 0,
        evaluation: "",
        suggestion: "",
        updated_at: "",
      },
      {
        id: 4,
        day: "2026-12-01",
        text: "本月过完高数第一轮",
        done: false,
        created_at: "",
        scope: "month",
        month: "2026-12",
        progress: 40,
        evaluation: "",
        suggestion: "",
        updated_at: "",
      },
    ],
  };
  stubBackend();
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("LearningPanel", () => {
  it("显示概览、倒计时，知识点按薄弱 / 到期 / 最近分组且不重复", async () => {
    await mount();

    expect(textOfBody()).toContain("距考试还有 25 天");
    expect(textOfBody()).toContain("56%");
    const groups = [...document.querySelectorAll(".concept-group")].map((group) => [
      group.querySelector("h4")?.textContent,
      [...group.querySelectorAll(".concept-name")].map((name) => name.textContent),
    ]);
    expect(groups).toEqual([
      ["薄弱", ["泰勒公式"]],
      ["到期", ["洛必达法则"]],
      ["最近", ["极限的定义"]],
    ]);
    expect(textOfBody()).toContain("预计回忆率 82% · 已逾期");
  });

  it("只答过一次且答错时避免展示 100% 记忆率，能点选考点、继续复盘和重新检验", async () => {
    const onPractice = vi.fn();
    view.weak = [concept("泰勒公式", { attempts: 1, correct: 0, streak: 0, retrievability: 1 })];
    await mount({ onPractice });
    await flush();
    expect(textOfBody()).toContain("上次答错");
    expect(textOfBody()).not.toContain("回忆率 100%");
    expect(textOfBody()).toContain("已作答，接着复盘");
    act(() => $(".practice-focus button")?.click());
    expect(onPractice).toHaveBeenLastCalledWith({ topic: "积分", resumeId: "older" });
    act(() => $(".practice-focus button:last-child")?.click());
    expect(onPractice).toHaveBeenLastCalledWith({ topic: "微分", source: "上次猜对了，换题检验" });
    act(() => byLabel("短练：泰勒公式")?.click());
    expect(onPractice).toHaveBeenLastCalledWith({ topic: "泰勒公式", source: "学情中的知识点" });
  });

  it("到期数和开始复习按钮用后端给的总数", async () => {
    view = { ...view, due_total: 57 };
    await mount();
    expect($(".learning-stats")?.textContent).toContain("57到期复习");
    expect($(".study-panel-actions button")?.textContent).toContain("(57)");
  });

  it("没有作答记录时给出空状态，不显示统计", async () => {
    view = { ...view, due: [], weak: [], recent: [], stats: { attempts: 0, correct: 0, concepts: 0 }, exam_days_left: null };
    await mount();

    expect(textOfBody()).toContain("做几道题，这里就会出现你的掌握情况");
    expect($(".learning-stats")).toBeNull();
    expect(textOfBody()).not.toContain("距考试还有");
    expect($<HTMLButtonElement>(".study-panel-actions button")?.disabled).toBe(false);
    expect($(".study-panel-actions button")?.textContent).toContain("AI 短练");
  });

  it("删除知识点要确认，确认后发 DELETE 并刷新、通知外面", async () => {
    const onChanged = vi.fn();
    await mount({ onChanged });

    act(() => byLabel("删除知识点：泰勒公式")?.click());
    await flush();
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);

    confirm();
    await flush();

    expect(calls).toContainEqual({
      method: "DELETE",
      url: `/learning/concepts/${encodeURIComponent("泰勒公式")}`,
      body: undefined,
    });
    expect(calls.filter((call) => call.url === "/learning" && call.method === "GET")).toHaveLength(2);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("学情页签里留一行指向个人资料，点了把控制权交出去", async () => {
    const onOpenProfile = vi.fn();
    await mount({ onOpenProfile });

    const link = $<HTMLButtonElement>(".learning-profile-link");
    expect(link?.textContent).toContain("AI 了解到的你");
    act(() => link?.click());
    expect(onOpenProfile).toHaveBeenCalledTimes(1);
  });

  it("可以由外面指定落在哪一页签，点页签会回调", async () => {
    const onTabChange = vi.fn();
    await mount({ tab: "mistakes", onTabChange });

    expect($(".ant-tabs-tab-active")?.textContent).toContain("错题本");
    expect(textOfBody()).toContain("你当时选的：A. 零");

    await openTab("学情");
    expect(onTabChange).toHaveBeenCalledWith("learning");
    expect($(".ant-tabs-tab-active")?.textContent).toContain("学情");
  });

  it("操作失败时提示后端给的原因，并照样刷新", async () => {
    await mount();
    failNext = "知识点名太长";
    act(() => byLabel("删除知识点：泰勒公式")?.click());
    await flush();
    confirm();
    await flush();

    expect(textOfBody()).toContain("知识点名太长");
    expect(calls.filter((call) => call.url === "/learning" && call.method === "GET")).toHaveLength(2);
  });

  it("开始复习把到期的知识点名交出去", async () => {
    const onReview = vi.fn();
    await mount({ onReview });

    act(() => $<HTMLElement>(".study-panel-actions button")?.click());
    expect(onReview).toHaveBeenCalledExactlyOnceWith(["洛必达法则"]);
  });

  it("页签标题带未攻克错题数和今天未完成的计划数", async () => {
    await mount();
    const titles = [...document.querySelectorAll(".ant-tabs-tab")].map((tab) => tab.textContent);
    expect(titles).toEqual(["学情", "错题本 (2)", "计划 (1)"]);
  });

  it("错题本按知识点分组，已攻克的折叠；可以问 AI", async () => {
    const onAsk = vi.fn();
    await mount({ onAsk });
    await openTab("错题本");

    const groups = [...document.querySelectorAll(".ant-tabs-content-active .concept-group")].map(
      (g) => g.querySelector("h4")?.textContent,
    );
    expect(groups).toEqual(["极限", "导数"]);
    expect(textOfBody()).toContain("已攻克 (1)");
    expect(textOfBody()).toContain("你当时选的：A. 零");
    expect(textOfBody()).toContain("正确答案：B. 一");

    act(() => buttonByText("问问 AI")?.click());
    expect(onAsk).toHaveBeenCalledOnce();
    expect(onAsk.mock.calls[0][0]).toContain("题目 m1");
  });

  it("再做一遍：点选后立即揭晓，答对发 POST 且这题仍留在原位", async () => {
    await mount();
    await openTab("错题本");
    act(() => buttonByText("再做一遍")?.click());
    expect(document.querySelector(".quiz-option.is-correct")).toBeNull();

    act(() => document.querySelectorAll<HTMLElement>(".quiz-option")[1]?.click());
    expect(document.querySelector(".quiz-option.is-correct")).not.toBeNull();
    await flush();

    const post = calls.find((call) => call.method === "POST");
    expect(post?.url).toBe("/learning/mistakes/m1/answer");
    expect(post?.body).toMatchObject({ choice: 1 });
    expect(typeof (post?.body as { elapsed_ms: number }).elapsed_ms).toBe("number");
    expect(document.querySelector(".quiz-option.is-correct")).not.toBeNull();
  });

  it("再做一遍答错：标红所选，仍发 POST", async () => {
    await mount();
    await openTab("错题本");
    act(() => buttonByText("再做一遍")?.click());
    act(() => document.querySelectorAll<HTMLElement>(".quiz-option")[2]?.click());
    await flush();

    expect(document.querySelector(".quiz-option.is-wrong")?.textContent).toContain("二");
    expect(calls.find((call) => call.method === "POST")?.body).toMatchObject({ choice: 2 });
  });

  it("删除错题要确认", async () => {
    await mount();
    await openTab("错题本");
    act(() => byLabel("删除错题：题目 m1")?.click());
    await flush();
    confirm();
    await flush();
    expect(calls).toContainEqual({ method: "DELETE", url: "/learning/mistakes/m1", body: undefined });
  });

  it("计划按本月 / 今天（含逾期）/ 接下来分组，显示倒计时", async () => {
    await mount();
    await openTab("计划");

    expect(textOfBody()).toContain("距考试还有 40 天");
    const groups = [...document.querySelectorAll(".ant-tabs-content-active .concept-group")].map((g) => [
      g.querySelector("h4")?.textContent,
      [...g.querySelectorAll(".inline-edit")].map((e) => e.textContent),
    ]);
    expect(groups).toEqual([
      ["本月", ["本月过完高数第一轮"]],
      ["今天", ["背单词", "做真题"]],
      ["接下来", ["复习线代"]],
    ]);
    // 逾期的那一项有明确标记
    expect(textOfBody()).toContain("逾期");
    expect(textOfBody()).toContain("本月目标 1 条");
  });

  it("勾选、进度、新增和删除都走接口", async () => {
    await mount();
    await openTab("计划");

    act(() => (byLabel("完成：做真题") as HTMLInputElement | null)?.click());
    await flush();
    expect(calls).toContainEqual({ method: "PATCH", url: "/plan/2", body: { done: true } });

    act(() => byLabel("提高进度：做真题")?.click());
    await flush();
    expect(calls).toContainEqual({ method: "PATCH", url: "/plan/2", body: { progress: 25 } });

    typeInto(byLabel("新计划") as HTMLInputElement, "整理错题");
    act(() => buttonByText("添加")?.click());
    await flush();
    expect(calls).toContainEqual({
      method: "POST",
      url: "/plan",
      body: { day: "2026-12-03", text: "整理错题", scope: "day" },
    });

    act(() => byLabel("删除计划：复习线代")?.click());
    await flush();
    confirm();
    await flush();
    expect(calls).toContainEqual({ method: "DELETE", url: "/plan/3", body: undefined });
  });

  it("有逾期项时能让 AI 重排；计划为空时有主按钮", async () => {
    const onAsk = vi.fn();
    await mount({ onAsk });
    await openTab("计划");
    act(() => buttonByText("让 AI 重排")?.click());
    expect(onAsk).toHaveBeenLastCalledWith(REPLAN_PROMPT);
    document.body.replaceChildren();

    plan = { ...plan, items: [] };
    await mount({ onAsk });
    await openTab("计划");
    act(() => buttonByText("让 AI 帮我制定计划")?.click());
    expect(onAsk).toHaveBeenLastCalledWith(PLAN_PROMPT);
  });

  it("读不到数据时提示，不白屏", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 501 })));
    await mount();
    expect(textOfBody()).toContain("无法读取学习数据");
  });

  it("读不到数据时可以就地重试", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 501 })));
    await mount();
    expect(textOfBody()).toContain("无法读取学习数据");

    stubBackend();
    const retry = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent?.replace(/\s/g, "") === "重试",
    );
    act(() => retry?.click());
    await flush();

    expect(textOfBody()).toContain("距考试还有 25 天");
    expect(document.querySelector(".learning-stats")).not.toBeNull();
  });
});
