/**
 * 画板的视口：笔迹坐标以画板宽度为单位，视口的顶边是 scrollY（同样以宽度为单位）。
 * 面板宽高比怎么变（侧边、全屏、旋转），视口高度跟着变，滚动只移动视口、不改笔迹。
 */

import type { Vec } from "./board";

/** 画布总像素的上限：全屏 iPad 上 3x 画布能到 3000 万像素，重画一次太贵。 */
export const MAX_CANVAS_PIXELS = 8_000_000;

/** 画布倍率：设备像素比最多取 2，再按总像素封顶。 */
export function canvasRatio(width: number, height: number, devicePixelRatio: number): number {
  const base = Math.min(2, Math.max(1, devicePixelRatio || 1));
  const pixels = width * height * base * base;
  return pixels > MAX_CANVAS_PIXELS ? Math.sqrt(MAX_CANVAS_PIXELS / (width * height)) : base;
}

/**
 * 画布的 2d 上下文。desynchronized 让 Chromium 走低延迟合成路径，手写更跟手；
 * Safari 会忽略这个参数，取不到就退回普通上下文。
 */
export function boardContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  return canvas.getContext("2d", { desynchronized: true }) ?? canvas.getContext("2d");
}

/** 滚动的上限：最后一笔最多滚到视口上三分之一处，下面永远留着可以接着写的空白。 */
export function maxScroll(inkBottom: number, viewHeight: number): number {
  return Math.max(0, inkBottom - viewHeight / 3);
}

/** 换模式、改窗口大小之后把视口夹回合法范围，顶部对应的笔迹位置尽量不变。 */
export function clampScroll(scrollY: number, inkBottom: number, viewHeight: number): number {
  return Math.min(maxScroll(inkBottom, viewHeight), Math.max(0, scrollY));
}

/** 视口上方还有笔迹。 */
export function hasAbove(scrollY: number): boolean {
  return scrollY > 0.001;
}

/** 视口下方还有笔迹。 */
export function hasBelow(inkBottom: number, scrollY: number, viewHeight: number): boolean {
  return inkBottom > scrollY + viewHeight + 0.001;
}

/** 右边那条细滚动条的位置和长度（按比例，0~1）；内容不足一屏时没有。 */
export function scrollBar(
  scrollY: number,
  inkBottom: number,
  viewHeight: number,
): { top: number; height: number } | undefined {
  const limit = maxScroll(inkBottom, viewHeight);
  if (limit <= 0) return undefined;
  const height = Math.max(0.06, viewHeight / (limit + viewHeight));
  return { top: Math.min(1 - height, scrollY / (limit + viewHeight)), height };
}

/** 滚轮 / 触控板：像素、行、页三种单位都换算成画板坐标的增量。 */
export function wheelDelta(event: { deltaY: number; deltaMode: number }, width: number): number {
  if (width <= 0) return 0;
  const line = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
  return (event.deltaY * line) / width;
}

/** 手指拖动滚动：手指往上（dy 为负）时露出下面的内容。 */
export function dragScroll(startScroll: number, startY: number, currentY: number, width: number): number {
  if (width <= 0) return startScroll;
  return startScroll - (currentY - startY) / width;
}

export type EscapeAction = "reader" | "side" | "close" | "none";

/** Esc 的次序：先关阅读器；全屏画板先退回侧边，侧边才关掉。窄窗口没有侧边，调用方传 full: false。 */
export function escapeAction(state: {
  readerOpen: boolean;
  boardOpen: boolean;
  full: boolean;
}): EscapeAction {
  if (state.readerOpen) return "reader";
  if (!state.boardOpen) return "none";
  return state.full ? "side" : "close";
}

/** 屏幕坐标（相对画布左上角）换算成画板坐标，加上视口偏移。 */
export function toBoardPoint(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number },
  scrollY: number,
): Vec {
  if (rect.width <= 0) return { x: 0, y: scrollY };
  return {
    x: (clientX - rect.left) / rect.width,
    y: (clientY - rect.top) / rect.width + scrollY,
  };
}
