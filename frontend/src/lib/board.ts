/**
 * 画板：iPadOS 备忘录那样的侧滑手写板。
 *
 * 笔迹的 x、y 都以画板宽度为单位：x 在 0~1，y 从顶边往下数、没有上限。面板宽高比怎么变，
 * 笔迹都只是等比缩放，不会变形；面板变矮时超出可视区的笔迹仍在数据里，变高了又露出来。
 * 需要给模型看时导出成图片，模型只认图片，不认这些点。
 */

/** 坐标：单位是画板宽度，左上角是原点。 */
export interface Vec {
  x: number;
  y: number;
}

export interface BoardPoint extends Vec {
  /** 压力 0~1。手指和鼠标没有压力，固定存 FIXED_PRESSURE。 */
  p: number;
}

export interface BoardRect extends Vec {
  width: number;
  height: number;
}

export interface Stroke {
  /** 基准线宽，按 BOARD_REFERENCE_WIDTH 宽的画布算，画布变宽变窄笔迹粗细跟着等比。 */
  width: number;
  points: BoardPoint[];
}

export type BoardTool = "pen" | "eraser" | "select";

/** 笔宽按 420px 宽的画布算，跟 iPad 上手写的观感接近。 */
const BOARD_REFERENCE_WIDTH = 420;
/** 画板笔迹颜色固定，导出给模型的图永远是白纸黑字。 */
const INK_COLOR = "#1f2328";
export const PEN_WIDTH = 2.6;
/** 没有压力数据时的压力；取 0.5 让线宽正好等于基准线宽。 */
export const FIXED_PRESSURE = 0.5;
/** 压力 0 到 1 把线宽从 0.4 倍拉到 1.6 倍，FIXED_PRESSURE 时是 1 倍。 */
const MIN_WIDTH_FACTOR = 0.4;
const WIDTH_FACTOR_SPAN = 1.2;
/** 压力每个点只往新值靠这么多：触控笔的压力读数有抖动，直接用线宽会一粗一细。 */
const PRESSURE_SMOOTHING = 0.5;
/** 橡皮擦按「碰到就整笔删掉」处理，容差以画板宽度为单位。 */
const ERASER_TOLERANCE = 0.02;
/** 笔迹 y 的硬上限：防止失控的坐标把滚动范围撑到无穷，正常使用远到不了这里。 */
export const MAX_BOARD_Y = 40;
/** 线宽最多是基准的这么多倍，剔除视口外的笔时留的余量按它算。 */
const MAX_WIDTH_FACTOR = MIN_WIDTH_FACTOR + WIDTH_FACTOR_SPAN;
/** 笔迹有没有变过的指纹：笔数、总点数和最后一个点；空画板是空串。 */
export function boardSignature(strokes: Stroke[]): string {
  const lastStroke = strokes[strokes.length - 1];
  const last = lastStroke?.points[lastStroke.points.length - 1];
  if (!last) return "";
  const points = strokes.reduce((sum, stroke) => sum + stroke.points.length, 0);
  return `${strokes.length}:${points}:${last.x.toFixed(4)},${last.y.toFixed(4)}`;
}

/** 整块画板导出时，在笔迹外留的白边。 */
const EXPORT_MARGIN = 0.04;
const MIN_EXPORT_SIZE = { width: 160, height: 120 };
/** 撤销栈最多留这么多步。 */
const HISTORY_LIMIT = 100;
/** 画板开出来的子会话，anchor.messageId 用这个前缀，正文里不会出现气泡。 */
const BOARD_ANCHOR_PREFIX = "board:";

export function boardAnchorId(conversationId: string): string {
  return `${BOARD_ANCHOR_PREFIX}${conversationId}`;
}

/** x 收进 0~1，y 收进 0~MAX_BOARD_Y。视口能滚，所以不再按当前画布高度截断。 */
export function clampPoint<T extends Vec>(point: T): T {
  return {
    ...point,
    x: Math.min(1, Math.max(0, point.x)),
    y: Math.min(MAX_BOARD_Y, Math.max(0, point.y)),
  };
}

/** 从拖动的两端算出左上角在前的矩形。 */
export function normalizeRect(start: Vec, end: Vec): BoardRect {
  const from = clampPoint(start);
  const to = clampPoint(end);
  return {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    width: Math.abs(to.x - from.x),
    height: Math.abs(to.y - from.y),
  };
}

function distanceToSegment(point: Vec, a: Vec, b: Vec): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(point.x - a.x, point.y - a.y);
  const t = Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

/** 笔画的包围盒；笔画不可变，按对象缓存，剔除和橡皮拖动时不用每次重扫点。 */
const boundsCache = new WeakMap<Stroke, BoardRect>();

export function strokeBounds(stroke: Stroke): BoardRect {
  const cached = boundsCache.get(stroke);
  if (cached) return cached;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const { x, y } of stroke.points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const bounds =
    minX > maxX
      ? { x: 0, y: 0, width: 0, height: 0 }
      : { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  boundsCache.set(stroke, bounds);
  return bounds;
}

/** 所有笔迹最深到哪儿（以画板宽度为单位），滚动范围按它算。 */
export function inkBottom(strokes: Stroke[]): number {
  let bottom = 0;
  for (const stroke of strokes) {
    const bounds = strokeBounds(stroke);
    bottom = Math.max(bottom, bounds.y + bounds.height);
  }
  return bottom;
}

/** 这一笔在视口的上下边界之间露不露得出来（线宽按最粗的情况留余量）。 */
export function strokeInView(stroke: Stroke, top: number, bottom: number): boolean {
  const bounds = strokeBounds(stroke);
  const margin = (stroke.width * MAX_WIDTH_FACTOR) / BOARD_REFERENCE_WIDTH + 0.005;
  return bounds.y + bounds.height + margin >= top && bounds.y - margin <= bottom;
}

/** 点到某一笔的距离够近就算碰到了。 */
export function strokeHit(stroke: Stroke, point: Vec, tolerance: number): boolean {
  const bounds = strokeBounds(stroke);
  if (
    point.x < bounds.x - tolerance ||
    point.x > bounds.x + bounds.width + tolerance ||
    point.y < bounds.y - tolerance ||
    point.y > bounds.y + bounds.height + tolerance
  ) {
    return false;
  }
  const [first] = stroke.points;
  if (!first) return false;
  if (stroke.points.length === 1) return Math.hypot(point.x - first.x, point.y - first.y) <= tolerance;
  return stroke.points.some(
    (_, index) =>
      index > 0 &&
      distanceToSegment(point, stroke.points[index - 1], stroke.points[index]) <= tolerance,
  );
}

/** 橡皮擦：碰到哪笔删哪笔。 */
export function eraseStrokes(strokes: Stroke[], point: Vec, tolerance = ERASER_TOLERANCE): Stroke[] {
  return strokes.filter((stroke) => !strokeHit(stroke, point, tolerance));
}

/** 只有触控笔的压力可信：手指和鼠标按下时浏览器报的压力是固定的 0.5 或 0，不代表力度。 */
export function inkPressure(pointerType: string, pressure: number, previous?: number): number {
  if (pointerType !== "pen") return FIXED_PRESSURE;
  const raw = Math.min(1, Math.max(0, pressure || 0));
  return previous === undefined ? raw : previous + (raw - previous) * PRESSURE_SMOOTHING;
}

/** 基准线宽按压力换算成这一点的线宽（未经画布缩放）。 */
export function pressureWidth(base: number, pressure: number): number {
  return base * (MIN_WIDTH_FACTOR + WIDTH_FACTOR_SPAN * pressure);
}

/** 画布和画板坐标的对应：像素 = (坐标 - 原点) * scale。scale 是每个画板宽度对应的像素数。 */
export interface BoardView {
  scale: number;
  x: number;
  y: number;
}

/**
 * 画一笔，从第 from 段开始，返回下次该从第几段接着画。
 * 笔迹按相邻点的中点连成二次曲线（控制点是原始点），每段取控制点的压力定线宽。
 * 最后一段随新点到来会变形，所以返回值不含它：边画边调用时已画好的部分不用重画。
 */
export function drawStroke(
  context: CanvasRenderingContext2D,
  { width, points }: Stroke,
  view: BoardView,
  from = 0,
): number {
  const count = points.length;
  if (count === 0) return 0;
  const toX = (x: number) => (x - view.x) * view.scale;
  const toY = (y: number) => (y - view.y) * view.scale;
  const unit = view.scale / BOARD_REFERENCE_WIDTH;
  const lineWidth = (point: BoardPoint) => Math.max(1, pressureWidth(width, point.p) * unit);
  context.strokeStyle = INK_COLOR;
  context.fillStyle = INK_COLOR;
  context.lineCap = "round";
  context.lineJoin = "round";

  if (count === 1) {
    const [point] = points;
    context.beginPath();
    context.arc(toX(point.x), toY(point.y), lineWidth(point) / 2, 0, Math.PI * 2);
    context.fill();
    return 0;
  }
  const mid = (index: number): Vec => {
    if (index === 0) return points[0];
    if (index === count) return points[count - 1];
    const a = points[index - 1];
    const b = points[index];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  for (let index = from; index < count; index++) {
    const start = mid(index);
    const end = mid(index + 1);
    const control = points[index];
    context.lineWidth = lineWidth(control);
    context.beginPath();
    context.moveTo(toX(start.x), toY(start.y));
    context.quadraticCurveTo(toX(control.x), toY(control.y), toX(end.x), toY(end.y));
    context.stroke();
  }
  return count - 1;
}

/** 擦掉画布重画一遍；面板和导出共用。 */
export function renderStrokes(
  context: CanvasRenderingContext2D,
  strokes: Stroke[],
  view: BoardView,
): void {
  context.clearRect(0, 0, context.canvas.width, context.canvas.height);
  const height = context.canvas?.height ?? Number.POSITIVE_INFINITY;
  const top = view.y;
  const bottom = view.y + height / view.scale;
  for (const stroke of strokes) {
    if (strokeInView(stroke, top, bottom)) drawStroke(context, stroke, view);
  }
}

/** 笔迹占的范围加一圈白边，导出整块画板时只导这一块，不带面板上下的空白。 */
export function inkBounds(strokes: Stroke[]): BoardRect | undefined {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const stroke of strokes) {
    if (stroke.points.length === 0) continue;
    // 每笔的包围盒有缓存，这里只合并矩形，不再逐点重扫一遍。
    const bounds = strokeBounds(stroke);
    minX = Math.min(minX, bounds.x);
    minY = Math.min(minY, bounds.y);
    maxX = Math.max(maxX, bounds.x + bounds.width);
    maxY = Math.max(maxY, bounds.y + bounds.height);
  }
  if (minX > maxX) return undefined;
  const x = Math.max(0, minX - EXPORT_MARGIN);
  const y = Math.max(0, minY - EXPORT_MARGIN);
  return {
    x,
    y,
    width: Math.min(1, maxX + EXPORT_MARGIN) - x,
    height: maxY + EXPORT_MARGIN - y,
  };
}

/** 导出图的像素尺寸：所有方向同一个比例（scale 像素每画板宽度），太小的区域补白而不是拉伸。 */
export function exportSize(area: BoardRect, scale: number): { width: number; height: number } {
  return {
    width: Math.max(MIN_EXPORT_SIZE.width, Math.ceil(area.width * scale)),
    height: Math.max(MIN_EXPORT_SIZE.height, Math.ceil(area.height * scale)),
  };
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob | undefined> {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob ?? undefined), "image/png"));
}

/**
 * 把画板（或其中一块）导出成 PNG；画板是空的时返回 undefined。
 * 白底：深色主题下画布是深色，但发给模型的图必须能看清。
 */
export async function boardImage(
  strokes: Stroke[],
  { rect, width = 840 }: { rect?: BoardRect; width?: number } = {},
): Promise<File | undefined> {
  const area = strokes.length === 0 ? undefined : (rect ?? inkBounds(strokes));
  if (!area) return undefined;
  const size = exportSize(area, width);

  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, size.width, size.height);
  for (const stroke of strokes) drawStroke(context, stroke, { scale: width, x: area.x, y: area.y });

  const blob = await canvasToBlob(canvas);
  if (!blob) return undefined;
  return new File([blob], "画板.png", { type: "image/png" });
}

/** 撤销栈：每一步存整份笔迹的快照（笔迹不可变，快照之间共享每一笔，不占多少内存）。 */
export interface BoardHistory {
  past: Stroke[][];
  present: Stroke[];
  future: Stroke[][];
}

export function createHistory(present: Stroke[]): BoardHistory {
  return { past: [], present, future: [] };
}

/** 记下一步；amend 为真时只改当前这一步（一次拖动擦掉好几笔，撤销时一起回来）。 */
export function pushHistory(history: BoardHistory, next: Stroke[], amend = false): BoardHistory {
  if (amend) return { ...history, present: next };
  return {
    past: [...history.past, history.present].slice(-HISTORY_LIMIT),
    present: next,
    future: [],
  };
}

export function undoHistory(history: BoardHistory): BoardHistory {
  const previous = history.past[history.past.length - 1];
  if (!previous) return history;
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
  };
}

export function redoHistory(history: BoardHistory): BoardHistory {
  const [next, ...future] = history.future;
  if (!next) return history;
  return { past: [...history.past, history.present], present: next, future };
}

/** Ctrl/Cmd+Z 撤销，加 Shift 或 Ctrl+Y 重做。 */
export function historyShortcut(
  event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">,
): "undo" | "redo" | undefined {
  if (event.altKey || !(event.ctrlKey || event.metaKey)) return undefined;
  const key = event.key.toLowerCase();
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  if (key === "y" && event.ctrlKey && !event.shiftKey) return "redo";
  return undefined;
}
