/**
 * 可视化卡片内部的缩放 / 平移。
 *
 * 只改外层容器的 `transform`，**不动 iframe 的宽高**：沙箱页不重排、不重新加载，
 * 图形里正在拖的滑块和播到一半的动画都还在原处，只是被放大 / 挪开看。
 *
 * 这里的坐标都是容器自身的像素：`x` / `y` 是相对容器中心的位移（还没乘 scale），
 * `focus` 是某个点在容器坐标里相对中心的位置。这样调用方只要给出容器宽高和
 * 事件相对容器的位置，剩下的算术都在纯函数里，能直接测。
 *
 * 全局页面缩放（`index.html` 的 `maximum-scale=1`）不动：那不是这里能碰的东西。
 */

export interface VisualZoom {
  /** 1 到 4 倍。1 倍就是原始大小，不能更小 —— 缩小没有意义，还会让内容飘出去。 */
  scale: number;
  /** 相对容器中心的水平位移，像素。 */
  x: number;
  /** 相对容器中心的垂直位移，像素。 */
  y: number;
}

export interface VisualSize {
  width: number;
  height: number;
}

/** 容器内的一个点，坐标相对容器中心（像素）。 */
export interface VisualFocus {
  x: number;
  y: number;
}

export const MIN_VISUAL_SCALE = 1;
export const MAX_VISUAL_SCALE = 4;
/** 双击 / 双指双击一下放到的倍数。 */
export const DOUBLE_TAP_SCALE = 2;
/** 工具栏 + / − 一次跨过的倍率。 */
export const ZOOM_STEP = 1.5;

/** 浮点比较的容差：4 倍以内的小数不需要更细。 */
const EPSILON = 0.001;

export const INITIAL_VISUAL_ZOOM: VisualZoom = { scale: MIN_VISUAL_SCALE, x: 0, y: 0 };

export function clampScale(scale: number): number {
  if (Number.isNaN(scale)) return MIN_VISUAL_SCALE;
  return Math.min(MAX_VISUAL_SCALE, Math.max(MIN_VISUAL_SCALE, scale));
}

/**
 * 一个方向上的位移上限：内容放大后比容器多出来的那一半。
 * 内容比容器还小（理论上不会，scale 最小是 1）时没有可挪的余量，只能居中。
 */
export function panLimit(extent: number, scale: number): number {
  if (!Number.isFinite(extent) || !Number.isFinite(scale)) return 0;
  return Math.max(0, (extent * (clampScale(scale) - 1)) / 2);
}

function clampOffset(offset: number, extent: number, scale: number): number {
  if (!Number.isFinite(offset)) return 0;
  const limit = panLimit(extent, scale);
  return Math.min(limit, Math.max(-limit, offset));
}

/** 把 scale 夹进范围，再把 x / y 夹回可视边界内。没变化时返回原对象（省一次重渲染）。 */
export function clampPan(zoom: VisualZoom, size: VisualSize): VisualZoom {
  const scale = clampScale(zoom.scale);
  const x = clampOffset(zoom.x, size.width, scale);
  const y = clampOffset(zoom.y, size.height, scale);
  if (scale === zoom.scale && x === zoom.x && y === zoom.y) return zoom;
  return { scale, x, y };
}

/**
 * 以 `focus` 为焦点缩到 `nextScale`：那个点始终停在手指底下。
 * 焦点是容器中心（默认 {0,0}）时就是 `+` / `−` 按钮的「围绕中心缩放」。
 */
export function zoomAt(
  zoom: VisualZoom,
  nextScale: number,
  size: VisualSize,
  focus: VisualFocus = { x: 0, y: 0 },
): VisualZoom {
  const scale = clampScale(nextScale);
  if (Math.abs(scale - zoom.scale) < EPSILON) return clampPan(zoom, size);
  // 焦点处的点在旧比例下的位置 p = (focus - x) / scale；新位移让它在屏幕上还是 focus。
  const k = scale / zoom.scale;
  const x = focus.x - (focus.x - zoom.x) * k;
  const y = focus.y - (focus.y - zoom.y) * k;
  return clampPan({ scale, x, y }, size);
}

/** 相对当前比例缩放（双指捏合、触控板捏合）。 */
export function zoomBy(
  zoom: VisualZoom,
  factor: number,
  size: VisualSize,
  focus: VisualFocus = { x: 0, y: 0 },
): VisualZoom {
  if (!Number.isFinite(factor) || factor <= 0) return zoom;
  return zoomAt(zoom, zoom.scale * factor, size, focus);
}

/** 单指拖动：`dx` / `dy` 是这一次移动的像素增量。 */
export function panBy(zoom: VisualZoom, dx: number, dy: number, size: VisualSize): VisualZoom {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return zoom;
  if (dx === 0 && dy === 0) return zoom;
  return clampPan({ scale: zoom.scale, x: zoom.x + dx, y: zoom.y + dy }, size);
}

export function resetZoom(): VisualZoom {
  return INITIAL_VISUAL_ZOOM;
}

/** 双击：已经放大了就复位，还是 1 倍就放到 2 倍（以点的位置为焦点）。 */
export function toggleZoomAt(zoom: VisualZoom, size: VisualSize, focus: VisualFocus): VisualZoom {
  if (isZoomed(zoom)) return resetZoom();
  return zoomAt(zoom, DOUBLE_TAP_SCALE, size, focus);
}

export function isZoomed(zoom: VisualZoom): boolean {
  return zoom.scale > MIN_VISUAL_SCALE + EPSILON;
}

/** 两根手指的一次采样：两指距离，加上中点在容器坐标里相对中心的位置。 */
export interface PinchSample {
  distance: number;
  x: number;
  y: number;
}

export function pinchSample(
  a: { x: number; y: number },
  b: { x: number; y: number },
  center: VisualFocus = { x: 0, y: 0 },
): PinchSample {
  const midX = (a.x + b.x) / 2 - center.x;
  const midY = (a.y + b.y) / 2 - center.y;
  return { distance: Math.hypot(b.x - a.x, b.y - a.y), x: midX, y: midY };
}

/**
 * 两指从 `prev` 挪到 `next`：先按距离比缩放（焦点是**上一次**的中点），再把中点移动多少就平移多少。
 *
 * 焦点必须取上一次的中点：缩放时先让旧中点底下的内容停住，再整体挪到新中点，
 * 内容才会跟着手指走。换成新中点当焦点会和后面的平移重复算一次，手指往右拖、图往左跑。
 * 距离为 0（两指重叠）时不动。
 */
export function applyPinch(
  zoom: VisualZoom,
  prev: PinchSample,
  next: PinchSample,
  size: VisualSize,
): VisualZoom {
  if (prev.distance <= 0 || !Number.isFinite(next.distance)) return zoom;
  const zoomed = zoomAt(zoom, (zoom.scale * next.distance) / prev.distance, size, {
    x: prev.x,
    y: prev.y,
  });
  return panBy(zoomed, next.x - prev.x, next.y - prev.y, size);
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** 只走 transform：不改宽高，iframe 不重新布局、不重新加载。 */
export function zoomTransform(zoom: VisualZoom): string {
  return `translate3d(${round(zoom.x)}px, ${round(zoom.y)}px, 0) scale(${round(zoom.scale)})`;
}

/** 工具栏上显示的「已放大到几成」。 */
export function zoomPercent(zoom: VisualZoom): number {
  return Math.round(zoom.scale * 100);
}
