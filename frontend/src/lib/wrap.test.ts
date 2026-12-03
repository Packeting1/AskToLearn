import { describe, expect, it } from "vitest";

import type { Insights, InsightsDay } from "./insights";
import type { TodayPlan } from "./plan";
import { type DailyWrapText, WRAP_LINE_MAX, dailyWrap, shouldWrap, weeklyReview } from "./wrap";

function plan(over: Partial<TodayPlan> = {}): TodayPlan {
  return {
    total: 3,
    done: 1,
    overdue: 0,
    items: [{ id: 1, text: "复盘错题", progress: 0, done: false }],
    ...over,
  };
}

function day(date: string, attempts: number, correct: number): InsightsDay {
  return { date, attempts, correct };
}

function insights(over: Partial<Insights> = {}): Insights {
  return {
    days: [],
    active_days: 0,
    streak_days: 0,
    attempts_30d: 0,
    correct_30d: 0,
    avg_elapsed_ms: null,
    weakest: [],
    slowest: [],
    mistakes_open: 0,
    mistakes_total: 0,
    ...over,
  };
}

function at(hour: number, minute = 0): Date {
  return new Date(2026, 11, 4, hour, minute, 0);
}

function expectShort(lines: string[]): void {
  for (const line of lines) {
    expect(Array.from(line).length).toBeLessThanOrEqual(WRAP_LINE_MAX);
  }
}

function linesOf(wrap: DailyWrapText): string[] {
  return [wrap.done, wrap.owed, wrap.next];
}

describe("shouldWrap", () => {
  it("21 点以后可以收尾，白天只有计划全完成才算", () => {
    expect(shouldWrap(at(21), plan({ total: 3, done: 1 }))).toBe(true);
    expect(shouldWrap(at(20, 59), plan({ total: 3, done: 1 }))).toBe(false);
    expect(shouldWrap(at(9), plan({ total: 3, done: 3 }))).toBe(true);
    expect(shouldWrap(at(9), plan({ total: 0, done: 0 }))).toBe(false);
    expect(shouldWrap(at(9), null)).toBe(false);
    expect(shouldWrap(at(23), null)).toBe(true);
  });
});

describe("dailyWrap", () => {
  it("0 数据也给出三行具体的话，不空着", () => {
    const wrap = dailyWrap({ now: at(22), todayPlan: null, dueCount: 0 });

    expect(wrap.done).toBe("今天没有安排计划。");
    expect(wrap.owed).toBe("今天没有欠账。");
    expect(wrap.next).toBe("明天先做 5 道题，找回节奏。");
    expectShort(linesOf(wrap));
  });

  it("逾期项说清楚还差几项、其中几项逾期", () => {
    const wrap = dailyWrap({
      now: at(22),
      todayPlan: plan({ total: 4, done: 1, overdue: 2 }),
      dueCount: 0,
    });

    expect(wrap.done).toBe("今天完成 1/4 项计划。");
    expect(wrap.owed).toContain("还差 3 项");
    expect(wrap.owed).toContain("2 项逾期");
    expectShort(linesOf(wrap));
  });

  it("计划全完成时说收尾，不把到期复习说成欠账已清", () => {
    const wrap = dailyWrap({
      now: at(14),
      todayPlan: plan({ total: 3, done: 3, overdue: 0 }),
      dueCount: 5,
    });

    expect(wrap.done).toBe("今天 3 项计划全部完成。");
    expect(wrap.owed).toBe("还欠：5 个知识点到期。");
    expect(wrap.next).toBe("明天先清 3 个到期知识点。");
    expectShort(linesOf(wrap));
  });

  it("明天第一步优先接 open loop，其次是薄弱点", () => {
    const withLoop = dailyWrap({
      now: at(22),
      todayPlan: plan({ total: 5, done: 2, overdue: 1 }),
      dueCount: 12,
      weakTopic: "极限",
      openLoop: "把 2019 数学二第 3 题重做一遍",
    });
    expect(withLoop.next).toContain("明天先做：");
    expect(withLoop.next).toContain("2019 数学二");
    expect(withLoop.next).not.toContain("极限");
    expect(withLoop.owed).toContain("12 个知识点到期");
    expectShort(linesOf(withLoop));

    const withWeak = dailyWrap({
      now: at(22),
      todayPlan: null,
      dueCount: 0,
      weakTopic: "极限",
    });
    expect(withWeak.next).toContain("极限");
    expectShort(linesOf(withWeak));
  });

  it("没有 open loop 和薄弱点时，用没做完的计划项当第一步", () => {
    const wrap = dailyWrap({
      now: at(22),
      todayPlan: plan({
        total: 2,
        done: 0,
        items: [{ id: 1, text: "复盘昨天的错题", progress: 0, done: false }],
      }),
      dueCount: 0,
    });

    expect(wrap.next).toContain("复盘昨天的错题");
  });

  it("超长输入截到 60 字以内，不把卡片撑破", () => {
    const long = "把这道题重做一遍并整理错因。".repeat(8);
    const wrap = dailyWrap({
      now: at(22),
      todayPlan: plan({ total: 9, done: 2, overdue: 3 }),
      dueCount: 120,
      weakTopic: long,
      openLoop: long,
    });

    expectShort(linesOf(wrap));
    expect(wrap.next.endsWith("…") || Array.from(wrap.next).length <= WRAP_LINE_MAX).toBe(true);
  });
});

describe("weeklyReview", () => {
  it("这 7 天没有做题就返回 null", () => {
    expect(weeklyReview(insights())).toBeNull();
    expect(weeklyReview(insights({ days: [day("2026-12-04", 0, 0)] }))).toBeNull();
    expect(
      weeklyReview(
        insights({
          days: [day("2026-12-04", 0, 0)],
          weakest: [{ concept: "极限", attempts: 5, correct: 2 }],
        }),
      ),
    ).toBeNull();
  });

  it("只切最近 7 天：跨周的那一条不重复算，零做题日不算活跃", () => {
    const days = [
      day("2026-11-26", 50, 50), // 第 8 天，应该被切掉
      day("2026-11-27", 0, 0),
      day("2026-11-28", 2, 1),
      day("2026-11-29", 2, 1),
      day("2026-11-30", 2, 1),
      day("2026-12-01", 2, 1),
      day("2026-12-02", 2, 1),
      day("2026-12-03", 2, 1),
    ];
    const review = weeklyReview(
      insights({
        days,
        weakest: [{ concept: "极限", attempts: 5, correct: 2 }],
      }),
    );

    expect(review).not.toBeNull();
    expect(review?.attempts).toBe(12);
    expect(review?.correct).toBe(6);
    expect(review?.accuracy).toBe(50);
    expect(review?.activeDays).toBe(6);
    expect(review?.summary).toContain("12 道题");
    expect(review?.summary).toContain("50%");
    expect(review?.weakest).toContain("极限");
    expect(review?.weakest).toContain("错了 3 次");
    expect(Array.from(review?.summary ?? "").length).toBeLessThanOrEqual(WRAP_LINE_MAX);
    expect(Array.from(review?.weakest ?? "").length).toBeLessThanOrEqual(WRAP_LINE_MAX);
  });

  it("正确数不会超过做题数，正确率按整数算", () => {
    const review = weeklyReview(
      insights({ days: [day("2026-12-04", 3, 9)] }),
    );
    expect(review?.correct).toBe(3);
    expect(review?.accuracy).toBe(100);
  });
});
