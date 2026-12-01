import { type FetchLike, backendFetch, getConfig } from "./backend";
import { call } from "./learning";

export interface PlanItem {
  id: number;
  day: string;
  text: string;
  done: boolean;
  created_at: string;
}

export interface PlanView {
  items: PlanItem[];
  today: string;
  exam_days_left: number | null;
}

/** 和后端计划项文字上限一致。 */
export const PLAN_TEXT_MAX = 80;
export const REPLAN_PROMPT = "我有几项计划没完成，帮我顺延重排。";

const backendRequest = backendFetch(getConfig);

/** 学生所在时区的日历日，不是 UTC 的。 */
export function localDate(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export async function fetchPlan(
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<PlanView> {
  const path = `/plan?today=${localDate()}`;
  return (await call(request, path, "GET", undefined, signal)).json();
}

export async function addPlanItem(day: string, text: string, request: FetchLike = backendRequest) {
  await call(request, "/plan", "POST", { day, text });
}

export async function updatePlanItem(
  id: number,
  patch: Partial<Pick<PlanItem, "done" | "text" | "day">>,
  request: FetchLike = backendRequest,
) {
  await call(request, `/plan/${id}`, "PATCH", patch);
}

export async function deletePlanItem(id: number, request: FetchLike = backendRequest) {
  await call(request, `/plan/${id}`, "DELETE");
}

/** 今天的项（含已勾掉的）、已逾期未完成的、之后的；更早已完成的不显示。 */
export function groupPlan(items: PlanItem[], today: string) {
  return {
    today: items.filter((item) => item.day === today),
    overdue: items.filter((item) => item.day < today && !item.done),
    upcoming: items.filter((item) => item.day > today),
  };
}

export function todayOpenCount(items: PlanItem[], today: string): number {
  return groupPlan(items, today).today.filter((item) => !item.done).length;
}
