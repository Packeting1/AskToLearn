import { ensureOk } from "./api";
import { type FetchLike, backendFetch, getConfig } from "./backend";
import { detailOf } from "./errors";

export interface InsightsDay {
  date: string;
  attempts: number;
  correct: number;
}

export interface WeakConcept {
  concept: string;
  attempts: number;
  correct: number;
}

export interface SlowConcept {
  concept: string;
  attempts: number;
  avg_elapsed_ms: number;
}

export interface Insights {
  /** 最近 30 天，升序，没做题的天补 0。 */
  days: InsightsDay[];
  active_days: number;
  streak_days: number;
  attempts_30d: number;
  correct_30d: number;
  avg_elapsed_ms: number | null;
  weakest: WeakConcept[];
  slowest: SlowConcept[];
  mistakes_open: number;
  mistakes_total: number;
}

export interface Analysis {
  text: string;
  created_at: string;
}

const backendRequest = backendFetch(getConfig);

/** 后端还没有这些接口（旧版本 404、记忆没开 501）时返回 undefined，界面显示一句说明。 */
async function optional<T>(
  path: string,
  signal: AbortSignal | undefined,
  request: FetchLike,
): Promise<T | undefined> {
  const response = await request(path, { signal });
  if (response.status === 404 || response.status === 501) return undefined;
  return (await ensureOk(response)).json();
}

/** 后端按这个偏移分天；`getTimezoneOffset` 是西为正，取反才是我们要的东为正。 */
export function timezoneOffset(now: Date = new Date()): number {
  return -now.getTimezoneOffset();
}

export async function fetchInsights(
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<Insights | undefined> {
  return optional<Insights>(`/learning/insights?tz=${timezoneOffset()}`, signal, request);
}

export async function fetchAnalysis(
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<Analysis | null | undefined> {
  const body = await optional<{ analysis: Analysis | null }>("/learning/analysis", signal, request);
  return body === undefined ? undefined : body.analysis;
}

const ANALYSIS_ERRORS: Record<number, string> = {
  409: "还没有足够的数据。先做几道题，或者填一下调查问卷。",
  429: "刚分析过，过几十秒再试。",
  503: "AI 现在没空分析，稍后再试。",
};

/** 让后端用当前的画像、笔记和做题记录写一份分析。 */
export async function generateAnalysis(request: FetchLike = backendRequest): Promise<Analysis> {
  const response = await request("/learning/analysis", { method: "POST" });
  if (!response.ok) {
    const friendly = ANALYSIS_ERRORS[response.status];
    if (friendly) throw new Error(friendly);
    if (response.status === 404 || response.status === 501) {
      throw new Error("这个后端还不支持学习分析，升级后端后再试。");
    }
    let detail: string | undefined;
    try {
      detail = detailOf(await response.json());
    } catch {
      detail = undefined;
    }
    throw new Error(detail ?? `分析失败（HTTP ${response.status}）`);
  }
  const body = (await response.json().catch(() => ({}))) as { analysis?: Analysis };
  if (body.analysis) return body.analysis;
  // POST 只表示"已经生成"，正文仍以 GET 为准。
  const latest = await fetchAnalysis(undefined, request);
  if (!latest) throw new Error("分析没有生成，稍后再试。");
  return latest;
}

/** 没有作答时返回 null，界面显示"—"。 */
export function accuracyOf(correct: number, attempts: number): number | null {
  if (attempts <= 0) return null;
  return Math.round((correct / attempts) * 100);
}

export function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms <= 0) return "—";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} 秒`;
  return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}
