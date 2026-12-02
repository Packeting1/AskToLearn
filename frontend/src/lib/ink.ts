/** 白纸画板上的一笔：屏幕坐标（CSS 像素）的折线。考场草稿和真题草稿共用。 */
export interface BoardStroke {
  points: { x: number; y: number }[];
}

export const INK_WIDTH = 2.2;
const INK_COLOR = "#1c1c1e";

/** 按设备像素比把整块画布重画一遍；笔迹也用 CSS 像素，所以缩放窗口不用改数据。 */
export function drawStrokes(canvas: HTMLCanvasElement, strokes: BoardStroke[]): void {
  const context = canvas.getContext("2d");
  if (!context) return;
  const ratio = canvas.width / Math.max(1, canvas.clientWidth);
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.strokeStyle = INK_COLOR;
  context.lineWidth = INK_WIDTH;
  context.lineCap = "round";
  context.lineJoin = "round";
  for (const stroke of strokes) {
    if (stroke.points.length === 0) continue;
    context.beginPath();
    context.moveTo(stroke.points[0].x, stroke.points[0].y);
    for (const point of stroke.points.slice(1)) context.lineTo(point.x, point.y);
    if (stroke.points.length === 1) context.lineTo(stroke.points[0].x + 0.01, stroke.points[0].y);
    context.stroke();
  }
}
