import { describe, expect, it } from "vitest";

import {
  MAX_CANVAS_PIXELS,
  canvasRatio,
  clampScroll,
  dragScroll,
  escapeAction,
  hasAbove,
  hasBelow,
  maxScroll,
  scrollBar,
  toBoardPoint,
  wheelDelta,
} from "./boardView";

describe("滚动范围", () => {
  it("最多滚到最后一笔在视口上三分之一的位置，下面留空白", () => {
    expect(maxScroll(10, 3)).toBe(9);
    expect(maxScroll(1, 3)).toBe(0);
    expect(clampScroll(-2, 10, 3)).toBe(0);
    expect(clampScroll(100, 10, 3)).toBe(9);
    expect(clampScroll(4, 10, 3)).toBe(4);
  });

  it("视口上方 / 下方还有没有笔迹", () => {
    expect(hasAbove(0)).toBe(false);
    expect(hasAbove(0.5)).toBe(true);
    expect(hasBelow(3, 0, 2)).toBe(true);
    expect(hasBelow(2, 0, 2)).toBe(false);
  });

  it("滚动条按内容比例给位置和长度，内容不满一屏时没有", () => {
    expect(scrollBar(0, 0, 2)).toBeUndefined();
    const bar = scrollBar(0, 9, 2);
    expect(bar?.height).toBeCloseTo(2 / (maxScroll(9, 2) + 2));
    expect(bar?.top).toBe(0);
    const end = scrollBar(maxScroll(9, 2), 9, 2)!;
    expect(end.top + end.height).toBeCloseTo(1);
  });
});

describe("输入换算", () => {
  it("滚轮：行、页、像素都按画板宽度换算，往下滚是正数", () => {
    expect(wheelDelta({ deltaY: 100, deltaMode: 0 }, 500)).toBeCloseTo(0.2);
    expect(wheelDelta({ deltaY: 1, deltaMode: 1 }, 160)).toBeCloseTo(0.1);
    expect(wheelDelta({ deltaY: 1, deltaMode: 2 }, 400)).toBeCloseTo(1);
    expect(wheelDelta({ deltaY: 100, deltaMode: 0 }, 0)).toBe(0);
  });

  it("手指拖动：往上拖露出下面的内容", () => {
    expect(dragScroll(1, 300, 200, 400)).toBeCloseTo(1.25);
    expect(dragScroll(1, 300, 400, 400)).toBeCloseTo(0.75);
  });

  it("屏幕坐标换算成画板坐标时要加上视口偏移", () => {
    const rect = { left: 10, top: 20, width: 400 };
    expect(toBoardPoint(210, 120, rect, 0)).toEqual({ x: 0.5, y: 0.25 });
    expect(toBoardPoint(210, 120, rect, 2.5)).toEqual({ x: 0.5, y: 2.75 });
    expect(toBoardPoint(0, 0, { ...rect, width: 0 }, 1)).toEqual({ x: 0, y: 1 });
  });
});

describe("Esc 的次序", () => {
  it("先关阅读器，再让全屏画板退回侧边，最后才关画板", () => {
    expect(escapeAction({ readerOpen: true, boardOpen: true, full: true })).toBe("reader");
    expect(escapeAction({ readerOpen: false, boardOpen: true, full: true })).toBe("side");
    expect(escapeAction({ readerOpen: false, boardOpen: true, full: false })).toBe("close");
    expect(escapeAction({ readerOpen: false, boardOpen: false, full: false })).toBe("none");
  });
});

describe("画布像素", () => {
  it("设备像素比最多 2，整块画布再按总像素封顶", () => {
    expect(canvasRatio(100, 100, 1)).toBe(1);
    expect(canvasRatio(100, 100, 3)).toBe(2);
    const ratio = canvasRatio(4000, 3000, 3);
    expect(ratio).toBeLessThan(2);
    expect(4000 * 3000 * ratio * ratio).toBeCloseTo(MAX_CANVAS_PIXELS);
  });
});
