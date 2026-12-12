import { backendRequest, call, getJson } from "./http";
import type { LearningView } from "./learning";
import type { MistakeList } from "./mistakes";
import type { PlanView } from "./plan";

export interface DrillSeed {
  topic?: string;
  source?: string;
  excerpt?: string;
}

export interface DrillRound {
  question: string;
  options: string[];
  hints: string[];
  attempt: { choice: number; level: number; changes: number; elapsed_ms: number } | null;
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
  if (!round.correct) return "答错";
  if (attempt.level) return "提示后答对";
  if (attempt.changes) return "改答后正确";
  return "独立答对";
}

const path = "/learning/drills";
export const recentDrills = (signal: AbortSignal, offset = 0) =>
  getJson<{ items: Drill[]; offline: boolean; has_more: boolean }>(`${path}?offset=${offset}`, signal);

export async function sendDrill(route: string, body: unknown, signal: AbortSignal): Promise<Drill> {
  return (await call(backendRequest, path + route, "POST", body, signal)).json();
}

export const removeDrill = (id: string) => call(backendRequest, `${path}/${id}`, "DELETE");
