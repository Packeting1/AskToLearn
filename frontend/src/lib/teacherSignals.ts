/** 「什么时候该打扰学生」的纯策略：只看输入信号，不碰 DOM、存储和时钟。
 *
 * 介入阶梯和触发条件见 `docs/AI-INTERACTION.md` 第 3、6 节。
 * 时间一律由调用方传入，便于测试；紧急提示（例如保存失败）不走这里。
 */

import type { AssistTrigger } from "./api";

export type Intervention = "silent" | "inline" | "card";

export interface SignalInput {
  /** 当前题已停留多少毫秒。 */
  elapsedMs?: number;
  /** 改选项次数。 */
  changes?: number;
  /** 同一知识点连续答错次数。 */
  wrongStreak?: number;
  /** 今天/逾期计划项数。 */
  overdue?: number;
  /** 距考试天数。 */
  examDays?: number;
  /** 距上次打开的天数。 */
  returningDays?: number;
  /** 正在输入、录音、拖画板：非紧急提示先不打扰。 */
  focused?: boolean;
  /** 模拟考进行中：一律不打扰。 */
  examMode?: boolean;
  /** 去重用的目标，例如题号或知识点。 */
  target?: string;
}

export interface TeacherSignal {
  trigger: AssistTrigger;
  key: string;
  level: Exclude<Intervention, "silent">;
  reason: string;
}

const STUCK_MS = 120_000;
const HESITATION_MS = 60_000;
const HESITATION_CHANGES = 3;
const WRONG_STREAK = 2;
const EXAM_SOON_DAYS = 7;
const RETURNING_DAYS = 2;

function signalOf(
  trigger: AssistTrigger,
  level: TeacherSignal["level"],
  reason: string,
  target: string | undefined,
): TeacherSignal {
  return {
    trigger,
    key: `${trigger}:${target?.trim() || "default"}`,
    level,
    reason,
  };
}

export function decideSignal(input: SignalInput): TeacherSignal | null {
  if (input.examMode || input.focused) return null;

  const { target, elapsedMs } = input;

  if (input.wrongStreak !== undefined && input.wrongStreak >= WRONG_STREAK) {
    return signalOf(
      "repeated_wrong",
      "card",
      `同一知识点连续答错 ${input.wrongStreak} 次。`,
      target,
    );
  }

  if (elapsedMs !== undefined && elapsedMs >= STUCK_MS) {
    return signalOf("stuck_question", "inline", "同一道题停留超过 2 分钟。", target);
  }

  if (input.changes !== undefined && input.changes >= HESITATION_CHANGES) {
    return signalOf("hesitation", "inline", `同一道题改选项 ${input.changes} 次。`, target);
  }
  if (elapsedMs !== undefined && elapsedMs >= HESITATION_MS) {
    return signalOf("hesitation", "inline", "同一道题停留超过 1 分钟。", target);
  }

  if (input.overdue !== undefined && input.overdue > 0) {
    return signalOf("overdue_plan", "inline", `有 ${input.overdue} 项计划已逾期。`, target);
  }

  if (input.examDays !== undefined && input.examDays <= EXAM_SOON_DAYS) {
    return signalOf("exam_soon", "inline", `距考试只剩 ${input.examDays} 天。`, target);
  }

  if (input.returningDays !== undefined && input.returningDays >= RETURNING_DAYS) {
    return signalOf("returning", "inline", `距上次打开已 ${input.returningDays} 天。`, target);
  }

  return null;
}

export interface BudgetState {
  /** 已关闭的提示 key -> 时间戳。 */
  dismissed: Record<string, number>;
  /** 本场学习会话主动提示次数。 */
  sessionCount: number;
  /** 上一次主动提示时间戳。 */
  lastAt?: number;
}

export const DISMISS_TTL_MS = 24 * 60 * 60 * 1000;
export const MIN_GAP_MS = 10 * 60 * 1000;
export const MAX_PER_SESSION = 3;

/** 关闭记录只保留一周，之后清掉，避免状态无限增长。 */
const DISMISS_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

function isDismissed(state: BudgetState, key: string, now: number): boolean {
  const at = state.dismissed[key];
  return at !== undefined && now - at < DISMISS_TTL_MS;
}

export function budgetAllows(signal: TeacherSignal, state: BudgetState, now: number): boolean {
  if (isDismissed(state, signal.key, now)) return false;
  if (state.sessionCount >= MAX_PER_SESSION) return false;
  if (state.lastAt !== undefined && now - state.lastAt < MIN_GAP_MS) return false;
  return true;
}

export function rememberSignal(
  _signal: TeacherSignal,
  state: BudgetState,
  now: number,
): BudgetState {
  const dismissed: Record<string, number> = {};
  for (const [key, at] of Object.entries(state.dismissed)) {
    if (now - at < DISMISS_KEEP_MS) dismissed[key] = at;
  }
  return { dismissed, sessionCount: state.sessionCount + 1, lastAt: now };
}
