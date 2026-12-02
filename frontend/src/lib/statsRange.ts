/** 规律页的年份范围：学生选的是「意图」（全部 / 近几年 / 某段），要等拿到这一科有哪些年才能落成 since / until。 */

export type RangeSelection =
  | { mode: "all" }
  | { mode: "recent"; count: number }
  | { mode: "range"; from: number; to: number };

/** 对应 `GET /bank/stats` 的 `since` / `until`；都没有就是全部年份。 */
export interface YearRange {
  since?: number;
  until?: number;
}

export const ALL_YEARS: RangeSelection = { mode: "all" };

/** 快捷档：近几年。 */
export const RECENT_PRESETS = [3, 5] as const;

const sorted = (years: readonly number[]) => [...years].sort((a, b) => a - b);

export function isWholeRange(range: YearRange): boolean {
  return range.since === undefined && range.until === undefined;
}

/**
 * 把选择落到这一科的年份上。覆盖了所有年份的选择当成「全部」，
 * 这样「近 5 年」遇到只有 3 套卷的科目时，请求和缓存都和「全部」是同一份。
 */
export function resolveRange(selection: RangeSelection, years: readonly number[]): YearRange {
  if (selection.mode === "all" || years.length === 0) return {};
  const list = sorted(years);
  let since: number;
  let until: number;
  if (selection.mode === "recent") {
    since = list[Math.max(0, list.length - selection.count)];
    until = list[list.length - 1];
  } else {
    since = Math.min(selection.from, selection.to);
    until = Math.max(selection.from, selection.to);
  }
  const whole = since <= list[0] && until >= list[list.length - 1];
  return whole ? {} : { since, until };
}

/** 缓存 key 的一段：同一个范围永远是同一个字符串。 */
export function rangeKey(range: YearRange): string {
  return isWholeRange(range) ? "all" : `${range.since ?? ""}-${range.until ?? ""}`;
}

export function rangeQuery(range: YearRange): string {
  const parts: string[] = [];
  if (range.since !== undefined) parts.push(`since=${range.since}`);
  if (range.until !== undefined) parts.push(`until=${range.until}`);
  return parts.length === 0 ? "" : `&${parts.join("&")}`;
}

export function inRange(year: number, range: YearRange): boolean {
  return (range.since === undefined || year >= range.since) && (range.until === undefined || year <= range.until);
}

export function selectionLabel(selection: RangeSelection): string {
  if (selection.mode === "all") return "全部年份";
  if (selection.mode === "recent") return `近 ${selection.count} 年`;
  const [from, to] = [Math.min(selection.from, selection.to), Math.max(selection.from, selection.to)];
  return from === to ? `${from} 年` : `${from}–${to}`;
}

/** 底部面板里点一个年份：改起点或终点，另一头被顶到的话跟着走，始终保持 from ≤ to。 */
export function setEdge(
  current: { from: number; to: number },
  edge: "from" | "to",
  year: number,
): { from: number; to: number } {
  if (edge === "from") return { from: year, to: Math.max(year, current.to) };
  return { from: Math.min(year, current.from), to: year };
}

/** 面板打开时的初值：沿用已选的范围，否则从最近一年往前取 5 年。 */
export function draftOf(selection: RangeSelection, years: readonly number[]): { from: number; to: number } {
  if (selection.mode === "range") {
    return { from: Math.min(selection.from, selection.to), to: Math.max(selection.from, selection.to) };
  }
  const list = sorted(years);
  const last = list[list.length - 1] ?? new Date().getFullYear();
  const count = selection.mode === "recent" ? selection.count : 5;
  return { from: list[Math.max(0, list.length - count)] ?? last, to: last };
}
