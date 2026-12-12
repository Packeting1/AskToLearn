import { backendRequest, call, getJson } from "./http";
import type { LearningView } from "./learning";
import type { MistakeList } from "./mistakes";
import type { PlanView } from "./plan";

export interface DrillSeed {
  topic?: string;
  source?: string;
  excerpt?: string;
  resumeId?: string;
}

export const CONFIDENCE = { guess: "猜的", unsure: "不确定", sure: "有把握" } as const;
export type Confidence = keyof typeof CONFIDENCE;

export interface DrillFocus {
  resume: { id: string; topic: string; demo: boolean; number: number; reflect: boolean } | null;
  retry: { topic: string; reason: string }[];
}

export interface DrillRound {
  question: string;
  options: string[];
  hints: string[];
  attempt: { choice: number; level: number; changes: number; elapsed_ms: number; confidence?: Confidence } | null;
  correct?: boolean;
  feedback?: { pattern: string; feedback: string };
  reasoning?: string;
  answer?: number;
  explanation?: string;
}

export interface Drill {
  id: string;
  topic: string;
  source: string;
  started: string;
  rounds: DrillRound[];
  next_step: string;
  demo: boolean;
  self_review?: boolean;
  version: number;
}

export function recommendDrill(view: LearningView, mistakes: MistakeList, plan: PlanView): DrillSeed {
  const open = mistakes.mistakes.filter((item) => !item.resolved_at);
  const both = view.due.find((item) => open.some((m) => m.concept === item.display));
  if (both) return { topic: both.display, source: "复习到期，且还有错题待巩固" };
  if (view.due[0]) return { topic: view.due[0].display, source: "已到复习时间" };
  if (open[0]) return { topic: open[0].concept, source: "最近的未攻克错题" };
  if (view.weak[0]) return { topic: view.weak[0].display, source: "近期薄弱考点" };
  const overdue = plan.items.find((item) => !item.done && item.scope === "day" && item.day < plan.today);
  if (overdue) return { topic: overdue.text.slice(0, 30), source: "逾期计划，可将下方文字改为具体考点" };
  return view.recent[0] ? { topic: view.recent[0].display, source: "最近练过的考点" } : {};
}

export function resultLabel(round: DrillRound) {
  const attempt = round.attempt;
  if (!attempt) return "待作答";
  if (!round.correct && attempt.confidence === "sure") return "有把握却答错";
  if (!round.correct) return "答错";
  if (attempt.confidence === "guess") return "猜对了";
  if (attempt.confidence === "unsure") return "答对但没把握";
  if (attempt.level) return "提示后答对";
  if (attempt.changes) return "改答后正确";
  return "独立答对";
}

export function reflectionQuestion(round: DrillRound) {
  const confidence = round.attempt?.confidence;
  if (!round.correct && confidence === "sure") return "这次没选对。你最有把握的那一步，用到了什么条件？";
  if (confidence === "guess") return `${round.correct ? "猜对了" : "这次没选对"}。如果再做一次，你会先看哪个条件？`;
  if (confidence === "unsure") return `${round.correct ? "选对了" : "这次没选对"}。哪一步让你拿不准？`;
  return round.correct ? "选对了。哪条条件让你确定这个答案？" : "这次没选对。你当时是怎么判断的？";
}

const path = "/learning/drills";
export const drillFocus = (signal: AbortSignal) => getJson<DrillFocus>(`${path}/focus`, signal);
export const recentDrills = (signal: AbortSignal, offset = 0, first?: string) =>
  getJson<{ items: Drill[]; offline: boolean; has_more: boolean }>(
    `${path}?offset=${offset}${first ? `&first=${encodeURIComponent(first)}` : ""}`, signal,
  );

export async function sendDrill(route: string, body: unknown, signal: AbortSignal): Promise<Drill> {
  return (await call(backendRequest, path + route, "POST", body, signal)).json();
}

export const removeDrill = (id: string) => call(backendRequest, `${path}/${id}`, "DELETE");
