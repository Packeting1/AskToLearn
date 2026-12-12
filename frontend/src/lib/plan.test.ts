import { describe, expect, it } from "vitest";

import {
  type PlanItem,
  addPlanItem,
  clampProgress,
  daysLeftInMonth,
  deletePlanItem,
  dueToday,
  fetchPlan,
  groupPlan,
  localDate,
  monthProgress,
  progressOf,
  scheduleReview,
  stepProgress,
  todayOpenCount,
  todayPlan,
  updatePlanItem,
} from "./plan";

function respond(body: BodyInit | null = null, init?: ResponseInit) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const request = (input: RequestInfo | URL, requestInit?: RequestInit) => {
    calls.push({ url: String(input), init: requestInit });
    return Promise.resolve(new Response(body, init));
  };
  return { request, calls };
}

const item = (id: number, day: string, over: Partial<PlanItem> = {}): PlanItem => ({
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
});

const monthGoal = (id: number, month: string, over: Partial<PlanItem> = {}): PlanItem =>
  item(id, `${month}-01`, { scope: "month", month, ...over });

describe("localDate", () => {
  it("用本地日期而不是 UTC", () => {
    expect(localDate(new Date(2026, 0, 5, 0, 30))).toBe("2026-01-05");
    expect(localDate(new Date(2026, 11, 31, 23, 59))).toBe("2026-12-31");
  });
});

describe("计划接口", () => {
  it("读取时带上本地今天", async () => {
    const { request, calls } = respond(JSON.stringify({ items: [], today: "x", exam_days_left: null }));
    await fetchPlan(undefined, request);
    expect(calls[0].url).toBe(`/plan?today=${localDate()}`);
  });

  it("老后端缺新字段时补上默认值", async () => {
    const body = JSON.stringify({
      today: "2026-12-03",
      exam_days_left: null,
      items: [
        { id: 1, day: "2026-12-03", text: "老数据", done: false, created_at: "x" },
        { id: 2, day: "2026-12-02", text: "做完了", done: true, created_at: "x" },
      ],
    });
    const { request } = respond(body);

    const plan = await fetchPlan(undefined, request);

    expect(plan.items[0]).toMatchObject({ scope: "day", month: null, progress: 0 });
    expect(plan.items[1]).toMatchObject({ scope: "day", progress: 100 });
    expect(plan.items[0].evaluation).toBe("");
  });

  it("从学习报告写入日计划时启用服务端去重", async () => {
    const { request, calls } = respond(JSON.stringify(item(3, "2026-12-13")));
    expect((await scheduleReview("2026-12-13", " 复查条件 ", request)).id).toBe(3);
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      day: "2026-12-13", text: "复查条件", scope: "day", reuse_existing: true,
    });
  });

  it("增、改、删", async () => {
    const { request, calls } = respond("{}");
    await addPlanItem("2026-12-03", "做真题", "day", request);
    await updatePlanItem(4, { done: true }, request);
    await updatePlanItem(4, { progress: 50 }, request);
    await deletePlanItem(4, request);
    expect(calls.map((call) => `${call.init?.method} ${call.url}`)).toEqual([
      "POST /plan",
      "PATCH /plan/4",
      "PATCH /plan/4",
      "DELETE /plan/4",
    ]);
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      day: "2026-12-03",
      text: "做真题",
      scope: "day",
    });
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({ done: true });
    expect(JSON.parse(String(calls[2].init?.body))).toEqual({ progress: 50 });
  });

  it("月计划发的是 1 号加 scope", async () => {
    const { request, calls } = respond("{}");
    await addPlanItem("2026-12-01", "过完高数", "month", request);
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      day: "2026-12-01",
      text: "过完高数",
      scope: "month",
    });
  });
});

describe("groupPlan", () => {
  const items = [
    item(1, "2026-12-01"),
    item(2, "2026-12-01", { done: true }),
    item(3, "2026-12-02"),
    item(4, "2026-12-02", { done: true }),
    item(5, "2026-12-04"),
    item(6, "2026-12-03", { done: true }),
    monthGoal(7, "2026-12", { progress: 50 }),
    monthGoal(8, "2027-01"),
  ];

  it("分成今天、已逾期未完成、接下来；更早已完成的不显示", () => {
    const groups = groupPlan(items, "2026-12-03");
    expect(groups.overdue.map((i) => i.id)).toEqual([1, 3]);
    expect(groups.today.map((i) => i.id)).toEqual([6]);
    expect(groups.upcoming.map((i) => i.id)).toEqual([5]);
  });

  it("月计划按所属月份分开，不混进日计划", () => {
    const groups = groupPlan(items, "2026-12-03");
    expect(groups.month.map((i) => i.id)).toEqual([7]);
    expect(groups.otherMonths.map((i) => i.id)).toEqual([8]);
    expect(groups.today.some((i) => i.scope === "month")).toBe(false);
  });

  it("「今天」那一组把逾期的排在前面", () => {
    expect(dueToday(items, "2026-12-03").map((i) => i.id)).toEqual([1, 3, 6]);
  });

  it("今天未完成数不含已勾掉的和逾期的", () => {
    expect(todayOpenCount(items, "2026-12-01")).toBe(1);
    expect(todayOpenCount(items, "2026-12-03")).toBe(0);
  });
});

describe("进度", () => {
  it("勾选就是 100%，没勾用记录的进度", () => {
    expect(progressOf(item(1, "2026-12-03"))).toBe(0);
    expect(progressOf(item(1, "2026-12-03", { progress: 75 }))).toBe(75);
    expect(progressOf(item(1, "2026-12-03", { done: true, progress: 0 }))).toBe(100);
  });

  it("一次走 25%，夹在 0–100", () => {
    expect(stepProgress(50, 25)).toBe(75);
    expect(stepProgress(75, 50)).toBe(100);
    expect(stepProgress(25, -50)).toBe(0);
    expect(clampProgress(140)).toBe(100);
    expect(clampProgress(-10)).toBe(0);
  });

  it("本月目标是平均进度，没有月计划时是 null", () => {
    const items = [monthGoal(1, "2026-12", { progress: 50 }), monthGoal(2, "2026-12", { progress: 100 })];
    expect(monthProgress(items, "2026-12-03")).toBe(75);
    expect(monthProgress([], "2026-12-03")).toBeNull();
  });

  it("算到月底还剩几天（今天算在内）", () => {
    expect(daysLeftInMonth("2026-12-01")).toBe(31);
    expect(daysLeftInMonth("2026-12-31")).toBe(1);
    expect(daysLeftInMonth("2026-02-01")).toBe(28);
    expect(daysLeftInMonth("2028-02-29")).toBe(1);
  });
});

describe("todayPlan", () => {
  const today = "2026-03-10";

  it("今天没有日计划也没有逾期项时是 null（月目标不算）", () => {
    expect(todayPlan([], today)).toBeNull();
    expect(todayPlan([monthGoal(1, "2026-03"), item(2, "2026-03-11")], today)).toBeNull();
    expect(todayPlan([item(3, "2026-03-09", { done: true })], today)).toBeNull();
  });

  it("统计今天和逾期的项，没做完的排在前面，只露前两项", () => {
    const items = [
      item(1, today, { done: true, progress: 100 }),
      item(2, today, { progress: 40 }),
      item(3, "2026-03-08", { progress: 10 }),
      item(4, today),
    ];
    expect(todayPlan(items, today)).toEqual({
      total: 4,
      done: 1,
      overdue: 1,
      items: [
        { id: 3, text: "项3", done: false, progress: 10 },
        { id: 2, text: "项2", done: false, progress: 40 },
      ],
    });
  });

  it("全做完时仍给一张卡，露出做完的项", () => {
    const plan = todayPlan([item(1, today, { done: true })], today);
    expect(plan).toMatchObject({ total: 1, done: 1, overdue: 0 });
    expect(plan?.items).toEqual([{ id: 1, text: "项1", done: true, progress: 100 }]);
  });
});
