import { describe, expect, it } from "vitest";

import { type PlanItem, addPlanItem, deletePlanItem, fetchPlan, groupPlan, localDate, todayOpenCount, updatePlanItem } from "./plan";

function respond(body: BodyInit | null = null, init?: ResponseInit) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const request = (input: RequestInfo | URL, requestInit?: RequestInit) => {
    calls.push({ url: String(input), init: requestInit });
    return Promise.resolve(new Response(body, init));
  };
  return { request, calls };
}

const item = (id: number, day: string, done = false): PlanItem => ({
  id,
  day,
  text: `项${id}`,
  done,
  created_at: "",
});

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

  it("增、改、删", async () => {
    const { request, calls } = respond("{}");
    await addPlanItem("2026-12-03", "做真题", request);
    await updatePlanItem(4, { done: true }, request);
    await deletePlanItem(4, request);
    expect(calls.map((call) => `${call.init?.method} ${call.url}`)).toEqual([
      "POST /plan",
      "PATCH /plan/4",
      "DELETE /plan/4",
    ]);
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ day: "2026-12-03", text: "做真题" });
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({ done: true });
  });
});

describe("groupPlan", () => {
  const items = [
    item(1, "2026-12-01"),
    item(2, "2026-12-01", true),
    item(3, "2026-12-02"),
    item(4, "2026-12-02", true),
    item(5, "2026-12-04"),
    item(6, "2026-12-03", true),
  ];

  it("分成今天、已逾期未完成、接下来；更早已完成的不显示", () => {
    const groups = groupPlan(items, "2026-12-03");
    expect(groups.overdue.map((i) => i.id)).toEqual([1, 3]);
    expect(groups.today.map((i) => i.id)).toEqual([6]);
    expect(groups.upcoming.map((i) => i.id)).toEqual([5]);
  });

  it("今天未完成数不含已勾掉的和逾期的", () => {
    expect(todayOpenCount(items, "2026-12-01")).toBe(1);
    expect(todayOpenCount(items, "2026-12-03")).toBe(0);
  });
});
