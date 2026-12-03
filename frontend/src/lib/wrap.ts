import type { Insights, WeakConcept } from "./insights";
import type { TodayPlan } from "./plan";

/** 每行最多 60 字：这是收尾卡，不是复盘报告。 */
export const WRAP_LINE_MAX = 60;

export interface DailyWrapInput {
  now: Date;
  todayPlan: TodayPlan | null | undefined;
  dueCount: number;
  weakTopic?: string | null;
  openLoop?: string | null;
}

export interface DailyWrapText {
  /** 今天完成了什么。 */
  done: string;
  /** 还欠什么。 */
  owed: string;
  /** 明天第一步，已经带上「明天先做：」。 */
  next: string;
}

export interface WeeklyReview {
  attempts: number;
  correct: number;
  /** 0–100。 */
  accuracy: number;
  activeDays: number;
  /** 一句最弱考点；没有明显薄弱点时也给一句事实。 */
  weakest: string;
  /** 一行摘要，可直接显示。 */
  summary: string;
}

function countOf(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const chars = Array.from(value.replace(/\s+/g, " ").trim());
  return chars.length > max ? chars.slice(0, max).join("") : chars.join("");
}

function clipLine(text: string, max = WRAP_LINE_MAX): string {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  if (chars.length <= max) return chars.join("");
  return `${chars.slice(0, Math.max(0, max - 1)).join("")}…`;
}

/** 用户写的收尾句可能已经带了标点，别写成「。。」。 */
function endSentence(text: string): string {
  return /[。！？!?；;…]$/.test(text) ? text : `${text}。`;
}

function doneLine(total: number, done: number): string {
  if (total === 0) return "今天没有安排计划。";
  if (done >= total) return `今天 ${total} 项计划全部完成。`;
  if (done > 0) return `今天完成 ${done}/${total} 项计划。`;
  return `今天的 ${total} 项计划还没开始。`;
}

function owedLine(
  total: number,
  done: number,
  overdue: number,
  dueCount: number,
  openLoop: string,
): string {
  const remaining = Math.max(0, total - done);
  const parts: string[] = [];
  if (remaining > 0) {
    parts.push(`计划还差 ${remaining} 项${overdue > 0 ? `，其中 ${overdue} 项逾期` : ""}`);
  }
  if (dueCount > 0) parts.push(`${dueCount} 个知识点到期`);
  // 没有计划和到期复习时，上次没做完的事就是唯一的欠账。
  if (parts.length === 0 && openLoop) parts.push(`上次的「${cleanText(openLoop, 16)}」还没收尾`);
  return parts.length > 0 ? clipLine(`还欠：${parts.join("；")}。`) : "今天没有欠账。";
}

function firstOpenPlanItem(plan: TodayPlan | null | undefined): string {
  if (!plan || !Array.isArray(plan.items)) return "";
  for (const item of plan.items) {
    if (!item || item.done) continue;
    const text = cleanText(item.text, 24);
    if (text) return text;
  }
  return "";
}

function nextLine(
  weakTopic: string,
  openLoop: string,
  planItem: string,
  remaining: number,
  dueCount: number,
): string {
  // 上次答应的事优先接上，其次是明确的最弱考点。
  if (openLoop) return clipLine(`明天先做：${endSentence(openLoop)}`);
  if (weakTopic) return clipLine(`明天先练「${weakTopic}」的一道错题。`);
  // 计划已经全完成时，残留的未完成条目不再当作下一步。
  if (remaining > 0 && planItem) return clipLine(`明天先补完「${planItem}」。`);
  if (remaining > 0) return clipLine(`明天先补完剩下的 ${remaining} 项计划。`);
  if (dueCount > 0) return clipLine(`明天先清 ${Math.min(dueCount, 3)} 个到期知识点。`);
  return "明天先做 5 道题，找回节奏。";
}

/** 晚上 21 点以后，或今天的计划都做完了，才值得弹「收个尾」。 */
export function shouldWrap(now: Date, plan: TodayPlan | null | undefined): boolean {
  if (now.getHours() >= 21) return true;
  if (!plan) return false;
  const total = countOf(plan.total);
  return total > 0 && countOf(plan.done) >= total;
}

/** 用本地计划 / 到期数 / 上次的 open loop 拼三行，不调模型。 */
export function dailyWrap(input: DailyWrapInput): DailyWrapText {
  const total = countOf(input.todayPlan?.total);
  const done = Math.min(total, countOf(input.todayPlan?.done));
  const remaining = Math.max(0, total - done);
  const overdue = Math.min(remaining, countOf(input.todayPlan?.overdue));
  const dueCount = countOf(input.dueCount);
  const weakTopic = cleanText(input.weakTopic, 20);
  const openLoop = cleanText(input.openLoop, 40);
  const planItem = firstOpenPlanItem(input.todayPlan);

  return {
    done: clipLine(doneLine(total, done)),
    owed: owedLine(total, done, overdue, dueCount, openLoop),
    next: nextLine(weakTopic, openLoop, planItem, remaining, dueCount),
  };
}

function weakestLine(list: WeakConcept[] | undefined): string {
  if (!Array.isArray(list)) return "还没有明显的薄弱点。";
  for (const row of list) {
    const concept = cleanText(row?.concept, 20);
    if (!concept) continue;
    const attempts = countOf(row?.attempts);
    const correct = Math.min(attempts, countOf(row?.correct));
    const wrong = attempts - correct;
    return clipLine(
      wrong > 0 ? `最弱是「${concept}」，最近错了 ${wrong} 次。` : `最弱是「${concept}」，再练一遍。`,
    );
  }
  return "还没有明显的薄弱点。";
}

/** 最近 7 天的做题情况；这 7 天一道题都没做就返回 null。 */
export function weeklyReview(insights: Insights): WeeklyReview | null {
  if (!insights || !Array.isArray(insights.days)) return null;
  // 后端按天升序补齐 30 天，最近 7 条就是最近 7 天；跨周只看切片，不看日历周。
  const week = insights.days.slice(-7);
  let attempts = 0;
  let correct = 0;
  let activeDays = 0;
  for (const day of week) {
    const dayAttempts = countOf(day?.attempts);
    const dayCorrect = Math.min(dayAttempts, countOf(day?.correct));
    attempts += dayAttempts;
    correct += dayCorrect;
    if (dayAttempts > 0) activeDays += 1;
  }
  if (attempts === 0) return null;
  const accuracy = Math.round((correct / attempts) * 100);
  return {
    attempts,
    correct,
    accuracy,
    activeDays,
    weakest: weakestLine(insights.weakest),
    summary: clipLine(`本周做了 ${attempts} 道题，正确率 ${accuracy}%，${activeDays} 天有练习。`),
  };
}
