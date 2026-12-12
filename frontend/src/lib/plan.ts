import { type FetchLike, backendFetch, getConfig } from "./backend";
import { call } from "./http";

/** 日计划是某一天要做的，月计划是这个月的阶段目标。 */
export type PlanScope = "day" | "month";

export interface PlanItem {
  id: number;
  day: string;
  text: string;
  done: boolean;
  created_at: string;
  scope: PlanScope;
  /** 月计划的 `YYYY-MM`；日计划是 null。 */
  month: string | null;
  /** 0–100，和 done 由后端统一换算。 */
  progress: number;
  /** AI 写的一句评价，空串表示没有。 */
  evaluation: string;
  /** AI 写的一句下一步建议，空串表示没有。 */
  suggestion: string;
  updated_at: string;
}

export interface PlanView {
  items: PlanItem[];
  today: string;
  exam_days_left: number | null;
}

/** 和后端计划项文字上限一致。 */
export const PLAN_TEXT_MAX = 80;
/** 进度按钮一次走 25%，触屏也好点。 */
export const PROGRESS_STEP = 25;
export const REPLAN_PROMPT =
  "我有几项计划没完成或者落后了，帮我调整进度，再把今天和这个月重排一下。";

const backendRequest = backendFetch(getConfig);

/** 学生所在时区的日历日，不是 UTC 的。 */
export function localDate(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** 老后端没有新字段：按日计划、没有评价补上，界面不用到处判空。 */
function normalizeItem(raw: Partial<PlanItem> & Pick<PlanItem, "id" | "day" | "text" | "done">) {
  const done = Boolean(raw.done);
  return {
    id: raw.id,
    day: raw.day,
    text: raw.text,
    done,
    created_at: raw.created_at ?? "",
    scope: raw.scope === "month" ? ("month" as const) : ("day" as const),
    month: raw.month ?? null,
    progress: typeof raw.progress === "number" ? raw.progress : done ? 100 : 0,
    evaluation: raw.evaluation ?? "",
    suggestion: raw.suggestion ?? "",
    updated_at: raw.updated_at ?? raw.created_at ?? "",
  } satisfies PlanItem;
}

export async function fetchPlan(
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<PlanView> {
  const path = `/plan?today=${localDate()}`;
  const body = (await (await call(request, path, "GET", undefined, signal)).json()) as PlanView;
  return { ...body, items: (body.items ?? []).map(normalizeItem) };
}

export async function scheduleReview(day: string, text: string, request: FetchLike = backendRequest) {
  const response = await call(request, "/plan", "POST", {
    day, text: text.trim(), scope: "day", reuse_existing: true,
  });
  return (await response.json()) as PlanItem;
}

export async function addPlanItem(
  day: string,
  text: string,
  scope: PlanScope = "day",
  request: FetchLike = backendRequest,
) {
  await call(request, "/plan", "POST", { day, text, scope });
}

export type PlanPatch = Partial<
  Pick<PlanItem, "done" | "text" | "day" | "progress" | "evaluation" | "suggestion" | "month">
>;

export async function updatePlanItem(
  id: number,
  patch: PlanPatch,
  request: FetchLike = backendRequest,
) {
  await call(request, `/plan/${id}`, "PATCH", patch);
}

export async function deletePlanItem(id: number, request: FetchLike = backendRequest) {
  await call(request, `/plan/${id}`, "DELETE");
}

const monthOf = (day: string) => day.slice(0, 7);

/**
 * 今天（含已勾掉的）、已逾期未完成的、之后的日计划，再加上月计划：
 * 本月的单独一组，别的月份的再过一组（排了下个月目标时也看得见）。
 */
export function groupPlan(items: PlanItem[], today: string) {
  const days = items.filter((item) => item.scope !== "month");
  const month = today.slice(0, 7);
  const months = items.filter((item) => item.scope === "month");
  const monthKey = (item: PlanItem) => item.month ?? monthOf(item.day);
  return {
    today: days.filter((item) => item.day === today),
    overdue: days.filter((item) => item.day < today && !item.done),
    upcoming: days.filter((item) => item.day > today),
    month: months.filter((item) => monthKey(item) === month),
    otherMonths: months.filter((item) => monthKey(item) !== month),
  };
}

/** 「今天」那一组：逾期的排在前面，和今天的日计划合成一屏。 */
export function dueToday(items: PlanItem[], today: string): PlanItem[] {
  const groups = groupPlan(items, today);
  return [...groups.overdue, ...groups.today];
}

export interface TodayPlan {
  total: number;
  done: number;
  overdue: number;
  /** 欢迎页卡片上露出的前两项，没做完的优先。 */
  items: Pick<PlanItem, "id" | "text" | "progress" | "done">[];
}

const TODAY_PREVIEW = 2;

/** 欢迎页「今天计划」卡的摘要；今天没有日计划也没有逾期项时是 null。 */
export function todayPlan(items: PlanItem[], today: string): TodayPlan | null {
  const list = dueToday(items, today);
  if (list.length === 0) return null;
  const open = list.filter((item) => !item.done);
  const ordered = [...open, ...list.filter((item) => item.done)];
  return {
    total: list.length,
    done: list.length - open.length,
    overdue: list.filter((item) => !item.done && item.day < today).length,
    items: ordered.slice(0, TODAY_PREVIEW).map((item) => ({
      id: item.id,
      text: item.text,
      done: item.done,
      progress: progressOf(item),
    })),
  };
}

export function todayOpenCount(items: PlanItem[], today: string): number {
  return groupPlan(items, today).today.filter((item) => !item.done).length;
}

/** 到月底还剩几天（今天算在内），比如 3 月 10 日是 22。 */
export function daysLeftInMonth(today: string): number {
  const [year, month, day] = today.split("-").map(Number);
  const last = new Date(year, month, 0).getDate();
  return Math.max(0, last - day + 1);
}

export function clampProgress(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)));
}

/** 进度按 0/25/50/75/100 走一步，夹在 0–100 之间。 */
export function stepProgress(current: number, delta: number): number {
  return clampProgress(clampProgress(current) + delta);
}

/** 本月目标的平均进度；没有月计划时是 null。 */
export function monthProgress(items: PlanItem[], today: string): number | null {
  const goals = groupPlan(items, today).month;
  if (goals.length === 0) return null;
  const total = goals.reduce((sum, item) => sum + clampProgress(item.progress), 0);
  return Math.round(total / goals.length);
}

/** 进度和勾选是同一件事：100% 就是做完了。 */
export function progressOf(item: PlanItem): number {
  return item.done ? 100 : clampProgress(item.progress);
}
