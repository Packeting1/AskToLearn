import { describe, expect, it } from "vitest";

import { FULL_RECT, MIN_CROP, cropPixels, dragRect, rotateRect, rotatedSize } from "./imageEdit";

describe("rotatedSize", () => {
  it("奇数次宽高互换", () => {
    expect(rotatedSize(800, 600, 0)).toEqual({ width: 800, height: 600 });
    expect(rotatedSize(800, 600, 1)).toEqual({ width: 600, height: 800 });
    expect(rotatedSize(800, 600, 2)).toEqual({ width: 800, height: 600 });
    expect(rotatedSize(800, 600, 3)).toEqual({ width: 600, height: 800 });
  });
});

describe("rotateRect", () => {
  const rect = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 };

  it("顺时针转：左上角的内容跑到右上角", () => {
    const turned = rotateRect(rect, 1);
    expect(turned.x).toBeCloseTo(0.4);
    expect(turned.y).toBeCloseTo(0.1);
    expect(turned.w).toBeCloseTo(0.4);
    expect(turned.h).toBeCloseTo(0.3);
  });

  it("顺时针再逆时针回到原位，转四次也回到原位", () => {
    const back = rotateRect(rotateRect(rect, 1), -1);
    for (const key of ["x", "y", "w", "h"] as const) expect(back[key]).toBeCloseTo(rect[key]);
    let spun = rect;
    for (let index = 0; index < 4; index += 1) spun = rotateRect(spun, 1);
    for (const key of ["x", "y", "w", "h"] as const) expect(spun[key]).toBeCloseTo(rect[key]);
  });

  it("整图转了还是整图", () => {
    expect(rotateRect(FULL_RECT, 1)).toEqual(FULL_RECT);
    expect(rotateRect(FULL_RECT, -1)).toEqual(FULL_RECT);
  });
});

describe("dragRect", () => {
  const start = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 };

  it("整块移动被夹在图内", () => {
    const moved = dragRect(start, "move", 0.1, -0.1);
    expect(moved.x).toBeCloseTo(0.3);
    expect(moved.y).toBeCloseTo(0.1);
    expect(moved.w).toBeCloseTo(0.5);
    expect(dragRect(start, "move", 5, 5)).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
    expect(dragRect(start, "move", -5, -5)).toEqual({ x: 0, y: 0, w: 0.5, h: 0.5 });
  });

  it("拖边只动这一条边，另一边不变", () => {
    const next = dragRect(start, "e", 0.1, 9);
    expect(next.x).toBeCloseTo(0.2);
    expect(next.y).toBeCloseTo(0.2);
    expect(next.w).toBeCloseTo(0.6);
    expect(next.h).toBeCloseTo(0.5);
  });

  it("拖角同时动两条边，往外拖不会出图", () => {
    const next = dragRect(start, "nw", -5, -5);
    expect(next.x).toBe(0);
    expect(next.y).toBe(0);
    expect(next.w).toBeCloseTo(0.7);
    expect(next.h).toBeCloseTo(0.7);
    const far = dragRect(start, "se", 5, 5);
    expect(far.x + far.w).toBeCloseTo(1);
    expect(far.y + far.h).toBeCloseTo(1);
  });

  it("往里拖不会小于最小尺寸，也不会翻过对边", () => {
    const next = dragRect(start, "w", 5, 0);
    expect(next.w).toBeCloseTo(MIN_CROP);
    expect(next.x + next.w).toBeCloseTo(0.7);
    const top = dragRect(start, "s", 0, -5);
    expect(top.h).toBeCloseTo(MIN_CROP);
    expect(top.y).toBeCloseTo(0.2);
  });
});

describe("cropPixels", () => {
  it("按比例换成像素并取整", () => {
    expect(cropPixels({ x: 0.25, y: 0.5, w: 0.5, h: 0.25 }, 800, 600)).toEqual({
      sx: 200,
      sy: 300,
      sw: 400,
      sh: 150,
    });
  });

  it("整图原样，贴边的框不会越界", () => {
    expect(cropPixels(FULL_RECT, 1000, 500)).toEqual({ sx: 0, sy: 0, sw: 1000, sh: 500 });
    const edge = cropPixels({ x: 0.9999, y: 0.9999, w: 0.5, h: 0.5 }, 100, 100);
    expect(edge.sx + edge.sw).toBeLessThanOrEqual(100);
    expect(edge.sy + edge.sh).toBeLessThanOrEqual(100);
    expect(edge.sw).toBeGreaterThanOrEqual(1);
  });
});
