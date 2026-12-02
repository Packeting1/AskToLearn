import { describe, expect, it } from "vitest";

import {
  DOUBLE_TAP_SCALE,
  INITIAL_VISUAL_ZOOM,
  MAX_VISUAL_SCALE,
  MIN_VISUAL_SCALE,
  type VisualZoom,
  ZOOM_STEP,
  applyPinch,
  clampPan,
  clampScale,
  isZoomed,
  panBy,
  panLimit,
  pinchSample,
  resetZoom,
  toggleZoomAt,
  zoomAt,
  zoomBy,
  zoomPercent,
  zoomTransform,
} from "./visualZoom";

const size = { width: 600, height: 400 };

/** 内容里的一个点（相对容器中心）现在画在屏幕的哪里。 */
function screenOf(zoom: VisualZoom, point: number): number {
  return point * zoom.scale + zoom.x;
}

describe("缩放范围", () => {
  it("夹在 1 到 4 倍之间，坏数字按 1 倍", () => {
    expect(clampScale(0.2)).toBe(MIN_VISUAL_SCALE);
    expect(clampScale(1.5)).toBe(1.5);
    expect(clampScale(9)).toBe(MAX_VISUAL_SCALE);
    expect(clampScale(Number.NaN)).toBe(MIN_VISUAL_SCALE);
    expect(clampScale(Number.POSITIVE_INFINITY)).toBe(MAX_VISUAL_SCALE);
  });

  it("1 倍时没有可挪的余量，倍数越大能挪得越远", () => {
    expect(panLimit(600, 1)).toBe(0);
    expect(panLimit(600, 2)).toBe(300);
    expect(panLimit(600, 4)).toBe(900);
    expect(panLimit(0, 4)).toBe(0);
    expect(panLimit(Number.NaN, 2)).toBe(0);
  });

  it("是 1 倍就不算放大，超过才算", () => {
    expect(isZoomed(INITIAL_VISUAL_ZOOM)).toBe(false);
    expect(isZoomed({ scale: 1.0004, x: 0, y: 0 })).toBe(false);
    expect(isZoomed({ scale: 1.01, x: 0, y: 0 })).toBe(true);
  });
});

describe("以焦点缩放", () => {
  it("焦点底下的内容放大前后停在原地", () => {
    const zoomed = zoomAt(INITIAL_VISUAL_ZOOM, 2, size, { x: 100, y: 60 });
    expect(zoomed).toEqual({ scale: 2, x: -100, y: -60 });

    // 焦点 (100, 60) 处那个内容点：放大后还在 (100, 60)。
    const pointX = (100 - zoomed.x) / zoomed.scale;
    expect(screenOf(zoomed, pointX)).toBeCloseTo(100);
    const pointY = (60 - zoomed.y) / zoomed.scale;
    expect(pointY * zoomed.scale + zoomed.y).toBeCloseTo(60);
  });

  it("焦点在边缘时平移被夹回边界，内容不会被拖丢", () => {
    // 不夹的话 x = 400 - 400 * 4 = -1200，左边会露出空白。
    const zoomed = zoomAt(INITIAL_VISUAL_ZOOM, 4, size, { x: 400, y: 0 });
    expect(zoomed.scale).toBe(4);
    expect(zoomed.x).toBe(-panLimit(size.width, 4));
  });

  it("不传焦点就是围绕容器中心缩放", () => {
    const zoomed = zoomAt(INITIAL_VISUAL_ZOOM, ZOOM_STEP, size);
    expect(zoomed).toEqual({ scale: ZOOM_STEP, x: 0, y: 0 });
  });

  it("缩回 1 倍时位移一起归零", () => {
    const zoomed = zoomAt({ scale: 1.2, x: 100, y: 0 }, 1, size);
    expect(zoomed).toEqual({ scale: 1, x: 0, y: 0 });
  });

  it("倍数没变时返回原对象，不白重渲染", () => {
    const zoom = { scale: 2, x: 40, y: 0 };
    expect(zoomAt(zoom, 2, size)).toBe(zoom);
  });

  it("zoomBy 按倍率算，坏倍率原样返回", () => {
    expect(zoomBy(INITIAL_VISUAL_ZOOM, 2, size).scale).toBe(2);
    expect(zoomBy(INITIAL_VISUAL_ZOOM, 0, size)).toBe(INITIAL_VISUAL_ZOOM);
    expect(zoomBy(INITIAL_VISUAL_ZOOM, Number.NaN, size)).toBe(INITIAL_VISUAL_ZOOM);
  });
});

describe("平移", () => {
  it("1 倍时拖不动（内容本来就是满的）", () => {
    expect(panBy(INITIAL_VISUAL_ZOOM, 50, 50, size)).toEqual(INITIAL_VISUAL_ZOOM);
  });

  it("2 倍时最多挪出多出来的那一半", () => {
    const zoomed = { scale: 2, x: 0, y: 0 };
    expect(panBy(zoomed, 500, -500, size)).toEqual({ scale: 2, x: 300, y: -200 });
    expect(panBy(zoomed, -120, 30, size)).toEqual({ scale: 2, x: -120, y: 30 });
    expect(panBy(zoomed, 0, 0, size)).toBe(zoomed);
  });

  it("容器变小后重新夹一遍，原来挪出去的部分收回来", () => {
    expect(clampPan({ scale: 4, x: 900, y: 600 }, { width: 300, height: 200 })).toEqual({
      scale: 4,
      x: 450,
      y: 300,
    });
  });

  it("没越界就返回原对象", () => {
    const zoom = { scale: 2, x: 100, y: -20 };
    expect(clampPan(zoom, size)).toBe(zoom);
  });
});

describe("重置与双击", () => {
  it("重置回到 1 倍、居中", () => {
    expect(resetZoom()).toEqual(INITIAL_VISUAL_ZOOM);
    expect(isZoomed(resetZoom())).toBe(false);
  });

  it("双击：1 倍放到 2 倍，已经放大就复位", () => {
    const doubled = toggleZoomAt(INITIAL_VISUAL_ZOOM, size, { x: 0, y: 0 });
    expect(doubled.scale).toBe(DOUBLE_TAP_SCALE);
    expect(toggleZoomAt(doubled, size, { x: 0, y: 0 })).toEqual(INITIAL_VISUAL_ZOOM);
  });
});

describe("双指捏合", () => {
  it("距离翻倍就放大一倍，旧中点底下的内容跟到新中点", () => {
    const zoomed = applyPinch(
      INITIAL_VISUAL_ZOOM,
      { distance: 100, x: 0, y: 0 },
      { distance: 200, x: 50, y: 0 },
      size,
    );
    expect(zoomed.scale).toBe(2);
    // 旧中点底下那个内容点在屏幕上要落在新中点，不能反过来跑。
    expect(screenOf(zoomed, 0)).toBeCloseTo(50);
  });

  it("收拢手指是缩小，最多回到 1 倍", () => {
    const zoomed = applyPinch(
      { scale: 1.5, x: 0, y: 0 },
      { distance: 200, x: 0, y: 0 },
      { distance: 50, x: 0, y: 0 },
      size,
    );
    expect(zoomed.scale).toBe(MIN_VISUAL_SCALE);
    expect(zoomed.x).toBe(0);
  });

  it("放大到 4 倍封顶", () => {
    const zoomed = applyPinch(
      { scale: 3.5, x: 0, y: 0 },
      { distance: 10, x: 0, y: 0 },
      { distance: 100, x: 0, y: 0 },
      size,
    );
    expect(zoomed.scale).toBe(MAX_VISUAL_SCALE);
  });

  it("两指重叠（距离为 0）时什么都不做", () => {
    const zoom = { scale: 2, x: 10, y: 10 };
    expect(applyPinch(zoom, { distance: 0, x: 0, y: 0 }, { distance: 0, x: 0, y: 0 }, size)).toBe(
      zoom,
    );
  });

  it("pinchSample 给距离和中点，中点是相对容器中心的", () => {
    expect(pinchSample({ x: 0, y: 0 }, { x: 100, y: 0 })).toEqual({
      distance: 100,
      x: 50,
      y: 0,
    });
    expect(pinchSample({ x: 10, y: 20 }, { x: 30, y: 20 }, { x: 10, y: 10 })).toEqual({
      distance: 20,
      x: 10,
      y: 10,
    });
  });
});

describe("渲染", () => {
  it("只走 transform，不改宽高", () => {
    expect(zoomTransform(INITIAL_VISUAL_ZOOM)).toBe("translate3d(0px, 0px, 0) scale(1)");
    expect(zoomTransform({ scale: 2, x: -100.12345, y: 60 })).toBe(
      "translate3d(-100.123px, 60px, 0) scale(2)",
    );
  });

  it("百分数四舍五入", () => {
    expect(zoomPercent(INITIAL_VISUAL_ZOOM)).toBe(100);
    expect(zoomPercent({ scale: 2.44, x: 0, y: 0 })).toBe(244);
    expect(zoomPercent({ scale: MAX_VISUAL_SCALE, x: 0, y: 0 })).toBe(400);
  });
});
