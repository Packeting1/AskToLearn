import { describe, expect, it } from "vitest";

import {
  COACH_STORAGE_KEY,
  type CoachPlace,
  type CoachState,
  NEXT_STEP_MAX,
  OPEN_LOOP_MAX,
  SESSION_SUMMARY_MAX,
  dismiss,
  isDismissed,
  loadCoach,
  markSeen,
  rememberConversation,
  rememberLoop,
  rememberPlace,
  rememberSummary,
  returningDays,
  saveCoach,
} from "./coach";

function storage(initial?: string) {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(COACH_STORAGE_KEY, initial);
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    data,
  };
}

const DAY = 24 * 60 * 60 * 1000;

describe("coach state", () => {
  it("没有记录时返回空状态", () => {
    expect(loadCoach(storage())).toEqual({ lastSeenAt: 0, dismissed: {} });
  });

  it("坏 JSON、坏字段都不炸，坏值回到默认", () => {
    expect(loadCoach(storage("{")).lastSeenAt).toBe(0);
    const state = loadCoach(
      storage(JSON.stringify({ lastSeenAt: "昨天", dismissed: { hint: "x" }, extra: 1 })),
    );
    expect(state).toEqual({ lastSeenAt: 0, dismissed: {} });
  });

  it("保存后能读回来，并记住上次会话", () => {
    const box = storage();
    let state = markSeen(EMPTY(), 1000);
    state = rememberConversation(state, "c1", "极限");
    saveCoach(box, state);
    expect(loadCoach(box)).toEqual(state);
  });

  it("returningDays 按整天算，没记录返回 null", () => {
    expect(returningDays(EMPTY(), 10 * DAY)).toBeNull();
    expect(returningDays(markSeen(EMPTY(), 10 * DAY), 10 * DAY + 1000)).toBe(0);
    expect(returningDays(markSeen(EMPTY(), 10 * DAY), 12 * DAY)).toBe(2);
  });

  it("关掉的提示 24 小时内静音，之后恢复", () => {
    const now = 100 * DAY;
    const state = dismiss(EMPTY(), "stuck:q1", now);
    expect(isDismissed(state, "stuck:q1", now + 1000)).toBe(true);
    expect(isDismissed(state, "stuck:q1", now + DAY + 1)).toBe(false);
    expect(isDismissed(state, "other", now)).toBe(false);
  });

  it("过期的关闭记录在下次关闭时被清掉", () => {
    const now = 100 * DAY;
    const old = dismiss(EMPTY(), "old", now);
    const later = dismiss(old, "new", now + 8 * DAY);
    expect(Object.keys(later.dismissed)).toEqual(["new"]);
  });
});

describe("连续记忆", () => {
  it("旧 localStorage 没有新字段也能读，保存后新字段能往返", () => {
    const old = storage(JSON.stringify({ lastSeenAt: 5, lastConversationTitle: "极限" }));
    expect(loadCoach(old)).toEqual({ lastSeenAt: 5, lastConversationTitle: "极限", dismissed: {} });

    const box = storage();
    let state = markSeen(EMPTY(), 1000);
    state = rememberPlace(state, {
      screen: "bank",
      tab: "exam",
      questionId: "q-1",
      title: "2019 数学二第 3 题",
    });
    state = rememberLoop(state, "把第 3 题重做一遍", "先看极限的定义");
    state = rememberSummary(state, "今天重做了极限错题，下一步看连续。");
    saveCoach(box, state);
    expect(loadCoach(box)).toEqual(state);
  });

  it("位置只存标识和标题，screen 非法时保持原状态", () => {
    const base = rememberPlace(EMPTY(), { screen: "plan", tab: "today" });
    expect(rememberPlace(base, { screen: "  " })).toBe(base);
    expect(rememberPlace(base, { screen: 42 } as unknown as CoachPlace)).toBe(base);

    const cleaned = rememberPlace(base, {
      screen: " bank ",
      tab: 42 as unknown as string,
      questionId: " q-1 ",
      title: "   ",
    });
    expect(cleaned.lastView).toEqual({ screen: "bank", questionId: "q-1" });
  });

  it("超长文本按字符截断，非法值不写进去", () => {
    const long = "字".repeat(400);
    const state = rememberLoop(rememberSummary(EMPTY(), long), long, long);
    expect(Array.from(state.openLoop ?? "")).toHaveLength(OPEN_LOOP_MAX);
    expect(Array.from(state.nextStep ?? "")).toHaveLength(NEXT_STEP_MAX);
    expect(Array.from(state.lastSessionSummary ?? "")).toHaveLength(SESSION_SUMMARY_MAX);

    const loaded = loadCoach(
      storage(
        JSON.stringify({
          lastSeenAt: 1,
          openLoop: 42,
          nextStep: long,
          lastSessionSummary: "   ",
          lastView: { screen: " bank ", tab: "exam" },
        }),
      ),
    );
    expect(loaded.openLoop).toBeUndefined();
    expect(Array.from(loaded.nextStep ?? "")).toHaveLength(NEXT_STEP_MAX);
    expect(loaded.lastSessionSummary).toBeUndefined();
    expect(loaded.lastView).toEqual({ screen: "bank", tab: "exam" });
  });

  it("收尾后传空值会清掉旧的 open loop 和下一步", () => {
    const state = rememberLoop(EMPTY(), "做真题", "先看极限");
    const cleared = rememberLoop(state, "", undefined);
    expect(cleared.openLoop).toBeUndefined();
    expect(cleared.nextStep).toBeUndefined();
  });

  it("摘要为空时清掉旧摘要，不改其它字段", () => {
    const state = rememberSummary(markSeen(EMPTY(), 99), "今天完成了两页");
    const cleared = rememberSummary(state, "  ");
    expect(cleared.lastSessionSummary).toBeUndefined();
    expect(cleared.lastSeenAt).toBe(99);
  });
});

function EMPTY(): CoachState {
  return { lastSeenAt: 0, dismissed: {} };
}
