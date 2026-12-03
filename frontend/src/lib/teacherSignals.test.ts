import { describe, expect, it } from "vitest";

import {
  budgetAllows,
  DISMISS_TTL_MS,
  decideSignal,
  MAX_PER_SESSION,
  MIN_GAP_MS,
  rememberSignal,
  type BudgetState,
  type SignalInput,
  type TeacherSignal,
} from "./teacherSignals";

const DAY_MS = 24 * 60 * 60 * 1000;

function decide(input: SignalInput): TeacherSignal {
  const signal = decideSignal(input);
  if (!signal) throw new Error("expected a signal");
  return signal;
}

function budget(overrides: Partial<BudgetState> = {}): BudgetState {
  return { dismissed: {}, sessionCount: 0, ...overrides };
}

describe("decideSignal", () => {
  it("考试中或专注时不打扰，即使信号很强", () => {
    expect(decideSignal({ examMode: true, wrongStreak: 5, overdue: 3 })).toBeNull();
    expect(decideSignal({ focused: true, elapsedMs: 300_000, wrongStreak: 5 })).toBeNull();
  });

  it("连错边界：1 次不提示，2 次升级为卡片", () => {
    expect(decideSignal({ wrongStreak: 1 })).toBeNull();
    const signal = decide({ wrongStreak: 2 });
    expect(signal.trigger).toBe("repeated_wrong");
    expect(signal.level).toBe("card");
    expect(signal.reason).toContain("连续答错");
  });

  it("卡题边界：119999 毫秒仍是犹豫，120000 毫秒才算卡住", () => {
    expect(decide({ elapsedMs: 119_999 }).trigger).toBe("hesitation");
    expect(decide({ elapsedMs: 120_000 }).trigger).toBe("stuck_question");
  });

  it("犹豫边界：2 次改选项 / 59999 毫秒不提示，3 次 / 60000 毫秒提示", () => {
    expect(decideSignal({ changes: 2 })).toBeNull();
    expect(decide({ changes: 3 }).trigger).toBe("hesitation");
    expect(decideSignal({ elapsedMs: 59_999 })).toBeNull();
    expect(decide({ elapsedMs: 60_000 }).trigger).toBe("hesitation");
  });

  it("逾期边界：0 项不提示，1 项提示", () => {
    expect(decideSignal({ overdue: 0 })).toBeNull();
    expect(decide({ overdue: 1 }).trigger).toBe("overdue_plan");
  });

  it("考试边界：7 天提醒，8 天不提醒", () => {
    expect(decide({ examDays: 7 }).trigger).toBe("exam_soon");
    expect(decideSignal({ examDays: 8 })).toBeNull();
  });

  it("回归边界：1 天不提示，2 天提示", () => {
    expect(decideSignal({ returningDays: 1 })).toBeNull();
    expect(decide({ returningDays: 2 }).trigger).toBe("returning");
  });

  it("优先级：连错 > 卡题 > 犹豫 > 逾期", () => {
    expect(decide({ wrongStreak: 2, elapsedMs: 200_000, overdue: 2 }).trigger).toBe(
      "repeated_wrong",
    );
    expect(decide({ elapsedMs: 200_000, overdue: 2 }).trigger).toBe("stuck_question");
    expect(decide({ elapsedMs: 60_000, overdue: 2 }).trigger).toBe("hesitation");
    expect(decide({ overdue: 2, examDays: 3 }).trigger).toBe("overdue_plan");
  });

  it("key 用 trigger + target，target 缺失或空白时回退 default", () => {
    expect(decide({ elapsedMs: 120_000, target: " q12 " }).key).toBe("stuck_question:q12");
    expect(decide({ elapsedMs: 120_000 }).key).toBe("stuck_question:default");
    expect(decide({ elapsedMs: 120_000, target: "   " }).key).toBe("stuck_question:default");
  });

  it("reason 写明触发条件，便于日志和测试排查", () => {
    expect(decide({ overdue: 3 }).reason).toContain("3");
    expect(decide({ examDays: 5 }).reason).toContain("5");
    expect(decide({ returningDays: 4 }).reason).toContain("4");
  });
});

describe("budgetAllows", () => {
  const signal = decide({ elapsedMs: 120_000, target: "q1" });

  it("24 小时内关掉过就不再打扰，过期后恢复", () => {
    const now = 100 * DAY_MS;
    const state = budget({ dismissed: { [signal.key]: now } });
    expect(budgetAllows(signal, state, now + 1)).toBe(false);
    expect(budgetAllows(signal, state, now + DISMISS_TTL_MS - 1)).toBe(false);
    expect(budgetAllows(signal, state, now + DISMISS_TTL_MS)).toBe(true);
  });

  it("其他 key 的关闭记录不影响当前信号", () => {
    expect(budgetAllows(signal, budget({ dismissed: { "other:q9": 0 } }), 1)).toBe(true);
  });

  it("两次主动提示至少隔 10 分钟", () => {
    const now = 10 * DAY_MS;
    const state = budget({ lastAt: now });
    expect(budgetAllows(signal, state, now + MIN_GAP_MS - 1)).toBe(false);
    expect(budgetAllows(signal, state, now + MIN_GAP_MS)).toBe(true);
  });

  it("每场会话最多 3 次", () => {
    expect(budgetAllows(signal, budget({ sessionCount: MAX_PER_SESSION - 1 }), 0)).toBe(true);
    expect(budgetAllows(signal, budget({ sessionCount: MAX_PER_SESSION }), 0)).toBe(false);
  });
});

describe("rememberSignal", () => {
  const signal = decide({ elapsedMs: 120_000 });

  it("本场计数 +1 并记下时间", () => {
    const now = 20 * DAY_MS;
    const next = rememberSignal(signal, budget({ sessionCount: 1 }), now);
    expect(next.sessionCount).toBe(2);
    expect(next.lastAt).toBe(now);
  });

  it("保留未满 7 天的关闭记录，清掉更早的", () => {
    const now = 100 * DAY_MS;
    const next = rememberSignal(
      signal,
      budget({
        dismissed: {
          fresh: now - 6 * DAY_MS,
          stale: now - 8 * DAY_MS,
          edge: now - 7 * DAY_MS,
        },
      }),
      now,
    );
    expect(next.dismissed).toEqual({ fresh: now - 6 * DAY_MS });
  });

  it("不改动传入的状态", () => {
    const state = budget({ dismissed: { old: 1 }, sessionCount: 2 });
    rememberSignal(signal, state, 5);
    expect(state).toEqual({ dismissed: { old: 1 }, sessionCount: 2 });
  });
});
