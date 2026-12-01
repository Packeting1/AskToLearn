import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";

import {
  type Stroke,
  boardAnchorId,
  clampPoint,
  eraseStrokes,
  isBoardAnchor,
  normalizeRect,
  strokeHit,
  strokesInRect,
} from "./board";
import { openBoardStore } from "./boardStore";

function line(fromX: number, fromY: number, toX: number, toY: number): Stroke {
  return { width: 2.6, points: [{ x: fromX, y: fromY }, { x: toX, y: toY }] };
}

describe("normalizeRect", () => {
  it("不管从哪个方向拖，都给左上角在前的矩形", () => {
    expect(normalizeRect({ x: 0.75, y: 0.75 }, { x: 0.25, y: 0.25 })).toEqual({
      x: 0.25,
      y: 0.25,
      width: 0.5,
      height: 0.5,
    });
  });

  it("拖出画布的部分裁掉", () => {
    expect(normalizeRect({ x: 0.5, y: 0.5 }, { x: 1.4, y: -0.2 })).toEqual({
      x: 0.5,
      y: 0,
      width: 0.5,
      height: 0.5,
    });
  });
});

describe("clampPoint", () => {
  it("把点收在 0 到 1 之间", () => {
    expect(clampPoint({ x: -0.5, y: 1.5 })).toEqual({ x: 0, y: 1 });
  });
});

describe("橡皮擦", () => {
  const strokes = [line(0.1, 0.1, 0.5, 0.1), line(0.1, 0.5, 0.5, 0.5)];

  it("碰到线段中间就删掉整笔", () => {
    expect(strokeHit(strokes[0], { x: 0.3, y: 0.11 }, 0.02)).toBe(true);
    expect(strokeHit(strokes[0], { x: 0.3, y: 0.2 }, 0.02)).toBe(false);
  });

  it("只删碰到的那一笔", () => {
    const left = eraseStrokes(strokes, { x: 0.3, y: 0.1 });
    expect(left).toHaveLength(1);
    expect(left[0].points[0].y).toBe(0.5);
  });

  it("什么都没碰到时原样返回", () => {
    expect(eraseStrokes(strokes, { x: 0.9, y: 0.9 })).toHaveLength(2);
  });
});

describe("strokesInRect", () => {
  it("框里只要有笔迹的点就算这块有内容", () => {
    const strokes = [line(0.1, 0.1, 0.2, 0.1), line(0.6, 0.6, 0.7, 0.6)];
    expect(strokesInRect(strokes, { x: 0, y: 0, width: 0.3, height: 0.3 })).toEqual([strokes[0]]);
  });
});

describe("画板子会话的 anchor", () => {
  it("用前缀区分普通消息，能认出来", () => {
    expect(boardAnchorId("main-1")).toBe("board:main-1");
    expect(isBoardAnchor("board:main-1")).toBe(true);
    expect(isBoardAnchor("message-1")).toBe(false);
  });
});

describe("openBoardStore", () => {
  const strokes = [line(0.1, 0.1, 0.5, 0.5)];

  it("按会话存笔迹，清空后读回来是空的", async () => {
    const store = await openBoardStore(new IDBFactory());
    expect(await store.load("a")).toEqual([]);

    await store.save("a", strokes);
    await store.save("b", [line(0.2, 0.2, 0.3, 0.3)]);
    expect(await store.load("a")).toEqual(strokes);
    expect(await store.load("b")).toHaveLength(1);

    await store.clear("a");
    expect(await store.load("a")).toEqual([]);
    expect(await store.load("b")).toHaveLength(1);
  });

  it("清空历史时连所有画板一起删", async () => {
    const store = await openBoardStore(new IDBFactory());
    await store.save("a", strokes);
    await store.save("b", strokes);
    await store.clearAll();
    expect(await store.load("a")).toEqual([]);
    expect(await store.load("b")).toEqual([]);
  });
});
