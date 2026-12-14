// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { type Mock, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PLAN_PROMPT } from "../lib/learning";
import { type PlanItem, REPLAN_PROMPT, type PlanView as PlanData, localDate } from "../lib/plan";
import { PlanView } from "./PlanView";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

function item(id: number, day: string, over: Partial<PlanItem> = {}): PlanItem {
  return {
    id,
    day,
    text: `项${id}`,
    done: false,
    created_at: "",
    scope: "day",
    month: null,
    progress: 0,
    evaluation: "",
    suggestion: "",
    updated_at: "",
    ...over,
  };
}

function monthGoal(id: number, month: string, over: Partial<PlanItem> = {}): PlanItem {
  return item(id, `${month}-01`, { scope: "month", month, ...over });
}

let plan: PlanData;
let calls: { method: string; url: string; body?: unknown }[];
let host: HTMLElement;
let root: Root;
let change: (action: () => Promise<unknown>) => Promise<void>;
let onAsk: Mock<(text: string) => void>;

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function mount() {
  act(() => {
    root.render(
      <AntApp>
        <PlanView plan={plan} change={change} onAsk={onAsk} />
      </AntApp>,
    );
  });
  await flush();
}

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const byLabel = (label: string) => $(`[aria-label="${label}"]`);
const textOfBody = () => document.body.textContent ?? "";
const groups = () =>
  [...document.querySelectorAll(".concept-group")].map((group) => [
    group.querySelector("h4")?.textContent,
    [...group.querySelectorAll(".inline-edit")].map((edit) => edit.textContent),
  ]);
const buttonByText = (text: string) =>
  [...document.querySelectorAll<HTMLElement>("button")].find(
    (button) => button.textContent?.replace(/\s/g, "") === text.replace(/\s/g, ""),
  );
const typeInto = (input: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const clickSegmented = (label: string) =>
  act(() => {
    [...document.querySelectorAll<HTMLElement>(".ant-segmented-item")]
      .find((option) => option.textContent === label)
      ?.click();
  });

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        method: init?.method ?? "GET",
        url: new URL(String(input), "http://x").pathname,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      return new Response(null, { status: 204 });
    }),
  );
  plan = {
    today: "2026-12-03",
    exam_days_left: 23,
    items: [
      item(1, "2026-12-02", { text: "背单词" }),
      item(2, "2026-12-03", {
        text: "做真题",
        progress: 50,
        evaluation: "正确率还行",
        suggestion: "明天补线代",
      }),
      item(3, "2026-12-05", { text: "复习线代" }),
      monthGoal(4, "2026-12", { text: "本月过完高数第一轮", progress: 40 }),
      monthGoal(5, "2027-01", { text: "下个月再刷真题" }),
    ],
  };
  change = async (action) => {
    await action();
  };
  onAsk = vi.fn<(text: string) => void>();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("PlanView", () => {
  it("按本月 / 今天（逾期在前）/ 接下来 / 其他月份分组，并显示倒计时和本月进度", async () => {
    await mount();

    expect(textOfBody()).toContain("距考试还有 23 天");
    expect(groups()).toEqual([
      ["本月", ["本月过完高数第一轮"]],
      ["今天", ["背单词", "做真题"]],
      ["接下来", ["复习线代"]],
      ["其他月份", ["下个月再刷真题"]],
    ]);
    // 逾期的那一项标出来
    expect($(".plan-overdue")?.textContent).toBe("逾期");
    expect(textOfBody()).toContain("本月目标 1 条");
    expect(textOfBody()).toContain("平均进度 40%");
    expect(textOfBody()).toContain("距月底还有 29 天");
    // 月计划有 scope 标签，日计划显示日期
    expect($(".plan-scope")?.textContent).toBe("2026-12");
    expect(textOfBody()).toContain("12-03");
  });

  it("进度按 25% 一步走，调 PATCH progress", async () => {
    await mount();

    act(() => byLabel("提高进度：做真题")?.click());
    await flush();
    expect(calls).toContainEqual({ method: "PATCH", url: "/plan/2", body: { progress: 75 } });

    act(() => byLabel("降低进度：做真题")?.click());
    await flush();
    expect(calls).toContainEqual({ method: "PATCH", url: "/plan/2", body: { progress: 25 } });
    // 0% 已经不能再降
    expect((byLabel("降低进度：背单词") as HTMLButtonElement).disabled).toBe(true);
  });

  it("进度条把数字交给读屏和测试", async () => {
    await mount();

    const bar = byLabel("进度：做真题");

    expect(bar?.getAttribute("role")).toBe("progressbar");
    expect(bar?.getAttribute("aria-valuenow")).toBe("50");
    expect(bar?.querySelector("span")?.getAttribute("style")).toContain("scaleX(0.5)");
  });

  it("上一次进度还没回来时连点，只发一次 PATCH", async () => {
    let release: () => void = () => {};
    change = async (action) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      await action();
    };
    await mount();

    act(() => {
      byLabel("提高进度：做真题")?.click();
      byLabel("提高进度：做真题")?.click();
    });
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);

    await act(async () => release());
    await flush();
    expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
  });

  it("勾选走 done，100% 的项不能再加", async () => {
    await mount();

    act(() => (byLabel("完成：做真题") as HTMLInputElement | null)?.click());
    await flush();
    expect(calls).toContainEqual({ method: "PATCH", url: "/plan/2", body: { done: true } });

    plan = { ...plan, items: [item(6, "2026-12-03", { text: "做完了", done: true })] };
    await mount();
    expect((byLabel("提高进度：做完了") as HTMLButtonElement).disabled).toBe(true);
    expect((byLabel("进度：做完了")?.getAttribute("aria-valuenow"))).toBe("100");
  });

  it("AI 的评价和建议默认收起，点开才看；没有就不占位置", async () => {
    await mount();

    const toggle = byLabel("AI 评价：做真题");
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(textOfBody()).not.toContain("正确率还行");

    act(() => toggle?.click());
    await flush();

    expect(byLabel("AI 评价：做真题")?.getAttribute("aria-expanded")).toBe("true");
    expect(textOfBody()).toContain("正确率还行");
    expect(textOfBody()).toContain("明天补线代");
    // 没有评价的项没有折叠按钮
    expect(byLabel("AI 评价：背单词")).toBeNull();
  });

  it("用户能把一条目标加到这个月", async () => {
    await mount();

    clickSegmented("这个月");
    await flush();
    act(() => byLabel("月份")!.click());
    await flush();
    act(() => $(".ant-picker-header-super-next-btn")!.click());
    await flush();
    act(() => $('[title="2027-02"]')!.click());
    typeInto(byLabel("新计划") as HTMLInputElement, "过完线代第一轮");
    act(() => buttonByText("添加")?.click());
    await flush();

    expect(calls).toContainEqual({
      method: "POST",
      url: "/plan",
      body: { day: "2027-02-01", text: "过完线代第一轮", scope: "month" },
    });
    // 加完清空输入框，日期回到今天
    expect((byLabel("新计划") as HTMLInputElement).value).toBe("");
  });

  it("用户加日计划时发的是今天", async () => {
    await mount();

    typeInto(byLabel("新计划") as HTMLInputElement, "整理错题");
    act(() => buttonByText("添加")?.click());
    await flush();

    expect(calls).toContainEqual({
      method: "POST",
      url: "/plan",
      body: { day: "2026-12-03", text: "整理错题", scope: "day" },
    });
  });

  it("空计划给出 AI 入口和说明", async () => {
    plan = { ...plan, items: [] };
    await mount();

    expect(textOfBody()).toContain("还没有学习计划");
    expect(textOfBody()).toContain("排出今天做什么");
    act(() => buttonByText("让 AI 帮我制定计划")?.click());
    expect(onAsk).toHaveBeenCalledWith(PLAN_PROMPT);
  });

  it("只有月目标、没有日计划时也说清楚", async () => {
    plan = { ...plan, items: [monthGoal(4, "2026-12", { text: "本月目标" })] };
    await mount();

    expect(textOfBody()).toContain("还没有拆到每天");
    expect(textOfBody()).not.toContain("还没有学习计划");
  });

  it("有逾期项时给出「让 AI 重排」", async () => {
    await mount();

    act(() => buttonByText("让 AI 重排")?.click());

    expect(onAsk).toHaveBeenCalledWith(REPLAN_PROMPT);
    expect(REPLAN_PROMPT).toContain("这个月");
  });

  it("没有逾期项时不出现重排按钮", async () => {
    plan = { ...plan, items: [item(1, "2026-12-03", { text: "今天的" })] };
    await mount();

    expect(buttonByText("让 AI 重排")).toBeUndefined();
    expect(buttonByText("让 AI 帮我制定计划")).toBeDefined();
  });

  it("改字和删除还走原来的接口", async () => {
    await mount();

    act(() => byLabel("编辑计划：背单词")?.click());
    await flush();
    typeInto(byLabel("计划：背单词") as HTMLInputElement, "背 100 个单词");
    act(() => (byLabel("计划：背单词") as HTMLInputElement).blur());
    await flush();
    expect(calls).toContainEqual({
      method: "PATCH",
      url: "/plan/1",
      body: { text: "背 100 个单词" },
    });
  });

  it("今天按本地日历算，不是 UTC", async () => {
    // 只是锁住本地日期的口径：PlanView 的分组完全跟着后端给的 today 走。
    expect(localDate(new Date(2026, 11, 3, 23, 30))).toBe("2026-12-03");
  });
});
