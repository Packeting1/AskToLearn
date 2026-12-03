import { describe, expect, it } from "vitest";

import {
  COACH_STORAGE_KEY,
  type CoachState,
  dismiss,
  isDismissed,
  loadCoach,
  markSeen,
  rememberConversation,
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

function EMPTY(): CoachState {
  return { lastSeenAt: 0, dismissed: {} };
}
