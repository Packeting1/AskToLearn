import { describe, expect, it } from "vitest";

import {
  FIXED_PRESSURE,
  PEN_WIDTH,
  type Stroke,
  boardSignature,
  drawStroke,
  eraseStrokes,
  renderStrokes,
  type Vec,
} from "./board";

/** 接近真实上限的一块画板：五千笔、每笔三十个点。 */
const STROKES = 5000;
const POINTS = 30;
const CANVAS = { width: 800, height: 600 };

function makeStrokes(): Stroke[] {
  return Array.from({ length: STROKES }, (_, strokeIndex) => ({
    width: PEN_WIDTH,
    points: Array.from({ length: POINTS }, (_, pointIndex) => ({
      x: pointIndex / (POINTS - 1),
      // 大部分落在视口（高 0.75 个画板宽）下面，用来测剔除。
      y: (strokeIndex * 0.37 + pointIndex * 0.002) % 60,
      p: FIXED_PRESSURE,
    })),
  }));
}

function fakeContext(): CanvasRenderingContext2D {
  return {
    canvas: CANVAS,
    clearRect() {},
    beginPath() {},
    moveTo() {},
    quadraticCurveTo() {},
    stroke() {},
    arc() {},
    fill() {},
  } as unknown as CanvasRenderingContext2D;
}

/** 改之前的样子：不剔除，逐笔全画。 */
function renderAll(context: CanvasRenderingContext2D, strokes: Stroke[]): void {
  context.clearRect(0, 0, CANVAS.width, CANVAS.height);
  for (const stroke of strokes) drawStroke(context, stroke, { scale: CANVAS.width, x: 0, y: 0 });
}

/** 改之前的样子：橡皮逐点扫，没有包围盒预筛。 */
function hitAll(stroke: Stroke, point: Vec, tolerance: number): boolean {
  const points = stroke.points;
  if (points.length === 1) return Math.hypot(point.x - points[0].x, point.y - points[0].y) <= tolerance;
  return points.some((_, index) => {
    if (index === 0) return false;
    const a = points[index - 1];
    const b = points[index];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared === 0) return Math.hypot(point.x - a.x, point.y - a.y) <= tolerance;
    const t = Math.min(
      1,
      Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared),
    );
    return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy)) <= tolerance;
  });
}

function eraseAll(strokes: Stroke[], point: Vec, tolerance: number): Stroke[] {
  return strokes.filter((stroke) => !hitAll(stroke, point, tolerance));
}

function time(run: () => void): number {
  run();
  const start = performance.now();
  const rounds = 3;
  for (let index = 0; index < rounds; index++) run();
  return (performance.now() - start) / rounds;
}

describe("画板性能基准（5000 笔 × 30 点）", () => {
  it("按包围盒剔除后，全量重画只画视口里的笔", () => {
    const strokes = makeStrokes();
    const view = { scale: CANVAS.width, x: 0, y: 0 };
    const context = fakeContext();
    const before = time(() => renderAll(context, strokes));
    const after = time(() => renderStrokes(context, strokes, view));
    console.log(`重画：改前 ${before.toFixed(1)}ms，改后 ${after.toFixed(1)}ms`);
    expect(after).toBeLessThan(before);
  });

  it("橡皮先用包围盒排除，远处的拖动不再逐点扫", () => {
    const strokes = makeStrokes();
    const point = { x: 0.5, y: 200 };
    const before = time(() => eraseAll(strokes, point, 0.02));
    const after = time(() => eraseStrokes(strokes, point, 0.02));
    console.log(`橡皮：改前 ${before.toFixed(1)}ms，改后 ${after.toFixed(1)}ms`);
    expect(after).toBeLessThan(before);
  });

  it("指纹仍是 O(总点数)，由外面按笔迹引用缓存", () => {
    const strokes = makeStrokes();
    const once = time(() => boardSignature(strokes));
    console.log(`指纹：一次 ${once.toFixed(1)}ms（每轮渲染只算一次，笔迹不变不重算）`);
    expect(once).toBeLessThan(200);
  });
});
