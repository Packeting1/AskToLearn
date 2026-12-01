/**
 * 画板：iPadOS 备忘录那样的侧滑手写板。
 *
 * 笔迹按归一化坐标存（0~1），换窗口大小重画也不会跑位；
 * 需要给模型看时导出成图片，模型只认图片，不认这些点。
 */

/** 归一化坐标：0 是左边/上边，1 是右边/下边。 */
export interface BoardPoint {
  x: number;
  y: number;
}

export interface BoardRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Stroke {
  /** 线宽按这个参考宽度换算，面板变宽变窄笔迹不会变粗变细。 */
  width: number;
  points: BoardPoint[];
}

export type BoardTool = "pen" | "eraser" | "select";

/** 笔宽按 420px 宽的画布算，跟 iPad 上手写的观感接近。 */
export const BOARD_REFERENCE_WIDTH = 420;
/** 画板笔迹颜色固定，导出给模型的图永远是白纸黑字。 */
export const INK_COLOR = "#1f2328";
export const PEN_WIDTH = 2.6;
/** 橡皮擦按「碰到就整笔删掉」处理，容差是归一化坐标下的距离。 */
export const ERASER_TOLERANCE = 0.02;
/** 画板开出来的子会话，anchor.messageId 用这个前缀，正文里不会出现气泡。 */
const BOARD_ANCHOR_PREFIX = "board:";

export function boardAnchorId(conversationId: string): string {
  return `${BOARD_ANCHOR_PREFIX}${conversationId}`;
}

export function isBoardAnchor(messageId: string): boolean {
  return messageId.startsWith(BOARD_ANCHOR_PREFIX);
}

export function clampPoint(point: BoardPoint): BoardPoint {
  return {
    x: Math.min(1, Math.max(0, point.x)),
    y: Math.min(1, Math.max(0, point.y)),
  };
}

/** 从拖动的两端算出左上角在前的矩形。 */
export function normalizeRect(start: BoardPoint, end: BoardPoint): BoardRect {
  const from = clampPoint(start);
  const to = clampPoint(end);
  return {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    width: Math.abs(to.x - from.x),
    height: Math.abs(to.y - from.y),
  };
}

function distanceToSegment(point: BoardPoint, a: BoardPoint, b: BoardPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(point.x - a.x, point.y - a.y);
  const t = Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

/** 点到某一笔的距离够近就算碰到了。 */
export function strokeHit(stroke: Stroke, point: BoardPoint, tolerance: number): boolean {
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
export function eraseStrokes(
  strokes: Stroke[],
  point: BoardPoint,
  tolerance = ERASER_TOLERANCE,
): Stroke[] {
  return strokes.filter((stroke) => !strokeHit(stroke, point, tolerance));
}

export function strokesInRect(strokes: Stroke[], rect: BoardRect): Stroke[] {
  return strokes.filter((stroke) =>
    stroke.points.some(
      (point) =>
        point.x >= rect.x &&
        point.x <= rect.x + rect.width &&
        point.y >= rect.y &&
        point.y <= rect.y + rect.height,
    ),
  );
}

interface RenderOptions {
  /** 画布像素宽高（按 backing store 算）。 */
  pixelWidth: number;
  pixelHeight: number;
  /** 要画出来的归一化区域，默认整块画板。 */
  view?: BoardRect;
}

function paint(
  context: CanvasRenderingContext2D,
  strokes: Stroke[],
  { pixelWidth, pixelHeight, view }: RenderOptions,
): void {
  const area = view ?? { x: 0, y: 0, width: 1, height: 1 };
  const spanX = area.width || 1;
  const spanY = area.height || 1;
  const scaleX = pixelWidth / spanX;
  const scaleY = pixelHeight / spanY;
  const penScale = scaleX / BOARD_REFERENCE_WIDTH;

  context.save();
  context.beginPath();
  context.rect(0, 0, pixelWidth, pixelHeight);
  context.clip();
  context.strokeStyle = INK_COLOR;
  context.fillStyle = INK_COLOR;
  context.lineCap = "round";
  context.lineJoin = "round";

  const toX = (x: number) => (x - area.x) * scaleX;
  const toY = (y: number) => (y - area.y) * scaleY;

  for (const stroke of strokes) {
    const lineWidth = Math.max(1, stroke.width * penScale);
    context.lineWidth = lineWidth;
    if (stroke.points.length === 1) {
      const [point] = stroke.points;
      context.beginPath();
      context.arc(toX(point.x), toY(point.y), lineWidth / 2, 0, Math.PI * 2);
      context.fill();
      continue;
    }
    context.beginPath();
    stroke.points.forEach((point, index) => {
      if (index === 0) context.moveTo(toX(point.x), toY(point.y));
      else context.lineTo(toX(point.x), toY(point.y));
    });
    context.stroke();
  }
  context.restore();
}

/** 擦掉画布重画一遍；面板和导出共用。 */
export function renderStrokes(
  context: CanvasRenderingContext2D,
  strokes: Stroke[],
  options: RenderOptions,
): void {
  context.clearRect(0, 0, options.pixelWidth, options.pixelHeight);
  paint(context, strokes, options);
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob | undefined> {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob ?? undefined), "image/png"));
}

/**
 * 把画板（或其中一块）导出成 PNG。
 * 白底：深色主题下画布是深色，但发给模型的图必须能看清。
 */
export async function boardImage(
  strokes: Stroke[],
  { rect, width = 840 }: { rect?: BoardRect; width?: number } = {},
): Promise<File | undefined> {
  const area = rect ?? { x: 0, y: 0, width: 1, height: 1 };
  const pixelWidth = Math.max(160, Math.round(width * area.width));
  const pixelHeight = Math.max(120, Math.round(width * area.height));

  const canvas = document.createElement("canvas");
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, pixelWidth, pixelHeight);
  paint(context, strokes, { pixelWidth, pixelHeight, view: rect });

  const blob = await canvasToBlob(canvas);
  if (!blob) return undefined;
  return new File([blob], "画板.png", { type: "image/png" });
}
