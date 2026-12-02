/**
 * 聊天区的「回到最新」按钮：离底部多远才浮出来、新内容提示怎么写、滚动要不要平滑。
 * 都是纯函数，ChatView 只负责量 DOM 和画按钮。
 */

/** 离底部超过这个距离就算"在上翻看旧内容"，和贴底判断共用。 */
export const LATEST_THRESHOLD_PX = 120;

/** 一条消息滚回到底部要用多久平滑滚动；减弱动态效果时改成立刻跳。
 * 浏览器的平滑滚动没有回调，所以按钮点完到真正到底之前，用这个时长忽略滚动事件。 */
export const LATEST_SNAP_MS = 1000;

export interface ScrollMetrics {
  scrollHeight: number;
  scrollTop: number;
  clientHeight: number;
}

/** 底部留给输入区的那块空白也算"底部"，所以距离不会因为输入区高度变成负数。 */
export function distanceFromBottom(element: ScrollMetrics): number {
  return Math.max(0, element.scrollHeight - element.scrollTop - element.clientHeight);
}

/** 距离超过阈值才显示；`reserved` 是输入区高度，底部那块空白不算离开底部。 */
export function shouldShowLatest(
  distance: number,
  reserved = 0,
  threshold = LATEST_THRESHOLD_PX,
): boolean {
  return distance > Math.max(0, threshold) + Math.max(0, reserved);
}

/** 概况文字：有新的条数就报条数，否则只写「回到最新」。 */
export function latestLabel(count: number): string {
  return count > 0 ? `${count} 条新消息` : "回到最新";
}

/** 读屏用的完整说明（可见文字可能只有「回到最新」加一个小圆点）。 */
export function latestAriaLabel(count: number, grew: boolean): string {
  if (count > 0) return `回到最新，有 ${count} 条新消息`;
  if (grew) return "回到最新，有新内容";
  return "回到最新";
}

/** 离开底部时记下最后一条消息（id 和它的正文长度），之后据此数新消息、看有没有新内容。 */
export function newMessagesSince(ids: string[], anchor: string | null): number {
  if (ids.length === 0) return 0;
  if (anchor === null) return ids.length;
  const index = ids.indexOf(anchor);
  // 锚点那条被删掉 / 换了会话：宁可不报条数，也不要报一个假的数字。
  return index < 0 ? 0 : ids.length - index - 1;
}

/** 同一条回答还在流式增长：比离开时的字多就算有新内容。 */
export function textGrew(length: number, baseline: number): boolean {
  return length > baseline;
}

/** 减弱动态效果时用 auto，别让需要它的人等一段平滑滚动。 */
export function scrollBehavior(reducedMotion: boolean): ScrollBehavior {
  return reducedMotion ? "auto" : "smooth";
}

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
