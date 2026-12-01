import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";

import {
  FIXED_PRESSURE,
  MAX_BOARD_Y,
  type Stroke,
  PEN_WIDTH,
  boardAnchorId,
  boardImage,
  boardSignature,
  clampPoint,
  createHistory,
  drawStroke,
  eraseStrokes,
  exportSize,
  historyShortcut,
  inkBottom,
  inkBounds,
  inkPressure,
  normalizeRect,
  pressureWidth,
  pushHistory,
  redoHistory,
  strokeBounds,
  strokeHit,
  strokeInView,
  undoHistory,
} from "./board";
import { migrateStrokes, openBoardStore } from "./boardStore";

function line(fromX: number, fromY: number, toX: number, toY: number): Stroke {
  return {
    width: PEN_WIDTH,
    points: [
      { x: fromX, y: fromY, p: FIXED_PRESSURE },
      { x: toX, y: toY, p: FIXED_PRESSURE },
    ],
  };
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

  it("拖出画布的部分裁掉，y 只受硬上限约束（视口能滚，不再按当前高度截断）", () => {
    expect(normalizeRect({ x: 0.5, y: 0.5 }, { x: 1.4, y: -0.2 })).toEqual({
      x: 0.5,
      y: 0,
      width: 0.5,
      height: 0.5,
    });
    expect(normalizeRect({ x: 0.5, y: 0.5 }, { x: 0.6, y: 3 }).height).toBe(2.5);
    expect(normalizeRect({ x: 0.5, y: MAX_BOARD_Y + 5 }, { x: 0.6, y: 0 }).height).toBe(MAX_BOARD_Y);
  });
});

describe("clampPoint", () => {
  it("x 收进 0 到 1，y 收进 0 到硬上限，其余字段原样带着", () => {
    expect(clampPoint({ x: -0.5, y: 1.5, p: 0.3 })).toEqual({ x: 0, y: 1.5, p: 0.3 });
    expect(clampPoint({ x: 2, y: -1 }).y).toBe(0);
    expect(clampPoint({ x: 2, y: 99 })).toEqual({ x: 1, y: MAX_BOARD_Y });
  });
});

describe("等比坐标", () => {
  it("画布只有宽度决定比例：同一笔在更矮的画布上不变形，只是下半截看不到", () => {
    const stroke = line(0.2, 0.2, 0.8, 1.4);
    const segment = (scale: number) => {
      const calls: number[][] = [];
      const context = {
        beginPath() {},
        stroke() {},
        moveTo: (x: number, y: number) => calls.push([x, y]),
        quadraticCurveTo: (_cx: number, _cy: number, x: number, y: number) => calls.push([x, y]),
      } as unknown as CanvasRenderingContext2D;
      drawStroke(context, stroke, { scale, x: 0, y: 0 });
      return calls[calls.length - 1];
    };
    const [x1, y1] = segment(400);
    const [x2, y2] = segment(800);
    expect(x2 / x1).toBeCloseTo(2);
    expect(y2 / y1).toBeCloseTo(2);
    expect(y1 / x1).toBeCloseTo(1.4 / 0.8);
  });

  it("超出当前高度的笔迹照样保留，橡皮也碰得到", () => {
    expect(eraseStrokes([line(0.1, 2.5, 0.5, 2.5)], { x: 0.3, y: 2.5 })).toEqual([]);
  });
});

describe("包围盒", () => {
  it("按笔画缓存包围盒；笔迹不可变，重算和缓存结果一样", () => {
    const stroke = line(0.2, 0.4, 0.8, 1.2);
    const bounds = strokeBounds(stroke);
    expect(bounds.x).toBeCloseTo(0.2);
    expect(bounds.y).toBeCloseTo(0.4);
    expect(bounds.width).toBeCloseTo(0.6);
    expect(bounds.height).toBeCloseTo(0.8);
    expect(strokeBounds(stroke)).toBe(bounds);
    expect(strokeBounds({ width: 2, points: [] })).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });

  it("inkBottom 取所有笔迹最深的点", () => {
    expect(inkBottom([])).toBe(0);
    expect(inkBottom([line(0.1, 0.2, 0.3, 0.9), line(0.1, 2.5, 0.5, 2.5)])).toBe(2.5);
  });

  it("视口剔除：上下边界之外（含线宽余量）的笔不画", () => {
    const stroke = line(0.1, 2, 0.5, 2.2);
    expect(strokeInView(stroke, 0, 3)).toBe(true);
    expect(strokeInView(stroke, 3, 4)).toBe(false);
    expect(strokeInView(stroke, 0, 1)).toBe(false);
    // 线宽会往包围盒外露一点，刚好贴着边界时仍要画。
    expect(strokeInView(stroke, 2.2, 2.3)).toBe(true);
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

describe("压力", () => {
  it("手指和鼠标不看压力，固定压力对应基准线宽", () => {
    expect(inkPressure("touch", 0.9)).toBe(FIXED_PRESSURE);
    expect(inkPressure("mouse", 0)).toBe(FIXED_PRESSURE);
    expect(pressureWidth(PEN_WIDTH, FIXED_PRESSURE)).toBeCloseTo(PEN_WIDTH);
  });

  it("触控笔的压力收进 0 到 1，并向新读数平滑靠拢", () => {
    expect(inkPressure("pen", 1.4)).toBe(1);
    expect(inkPressure("pen", Number.NaN)).toBe(0);
    expect(inkPressure("pen", 1, 0.2)).toBeCloseTo(0.6);
  });

  it("压力越大线越粗，范围是基准的 0.4 到 1.6 倍", () => {
    expect(pressureWidth(2, 0)).toBeCloseTo(0.8);
    expect(pressureWidth(2, 1)).toBeCloseTo(3.2);
    expect(pressureWidth(2, 0.8)).toBeGreaterThan(pressureWidth(2, 0.3));
  });

  it("按压力变宽绘制：每段线宽取控制点的压力，面板缩放时等比", () => {
    const stroke: Stroke = {
      width: 4.2,
      points: [
        { x: 0.1, y: 0.1, p: 0 },
        { x: 0.5, y: 0.1, p: 1 },
        { x: 0.9, y: 0.1, p: 1 },
      ],
    };
    const widths: number[] = [];
    const context = {
      lineWidth: 0,
      beginPath() {},
      moveTo() {},
      quadraticCurveTo() {},
      stroke() {
        widths.push(context.lineWidth);
      },
    } as unknown as CanvasRenderingContext2D;
    expect(drawStroke(context, stroke, { scale: 420, x: 0, y: 0 })).toBe(2);
    expect(widths).toHaveLength(3);
    expect(widths[0]).toBeCloseTo(4.2 * 0.4);
    expect(widths[1]).toBeCloseTo(4.2 * 1.6);
    widths.length = 0;
    drawStroke(context, stroke, { scale: 840, x: 0, y: 0 });
    expect(widths[1]).toBeCloseTo(4.2 * 1.6 * 2);
  });

  it("边画边接着画：从上次返回的段数继续，不重画已定型的段", () => {
    const points = [0, 1, 2, 3].map((i) => ({ x: i / 10, y: 0.1, p: FIXED_PRESSURE }));
    let strokes = 0;
    const context = {
      beginPath() {},
      moveTo() {},
      quadraticCurveTo() {},
      stroke: () => strokes++,
    } as unknown as CanvasRenderingContext2D;
    const settled = drawStroke(context, { width: 2, points: points.slice(0, 3) }, { scale: 400, x: 0, y: 0 });
    expect(settled).toBe(2);
    strokes = 0;
    drawStroke(context, { width: 2, points }, { scale: 400, x: 0, y: 0 }, settled);
    expect(strokes).toBe(2);
  });
});

describe("撤销与重做", () => {
  const a = line(0.1, 0.1, 0.2, 0.2);
  const b = line(0.3, 0.3, 0.4, 0.4);

  it("撤销回到上一步，重做再回来，新的一步会清掉重做栈", () => {
    let history = pushHistory(pushHistory(createHistory([]), [a]), [a, b]);
    history = undoHistory(history);
    expect(history.present).toEqual([a]);
    expect(redoHistory(history).present).toEqual([a, b]);
    history = pushHistory(history, [a, line(0.5, 0.5, 0.6, 0.6)]);
    expect(history.future).toEqual([]);
    expect(redoHistory(history)).toBe(history);
  });

  it("清空也能撤销", () => {
    const history = pushHistory(createHistory([a, b]), []);
    expect(undoHistory(history).present).toEqual([a, b]);
  });

  it("没有可撤销或可重做的就原样返回", () => {
    const history = createHistory([a]);
    expect(undoHistory(history)).toBe(history);
    expect(redoHistory(history)).toBe(history);
  });

  it("amend 并入当前这一步：一次拖动擦掉好几笔，撤销一次全回来", () => {
    let history = createHistory([a, b]);
    history = pushHistory(history, [b]);
    history = pushHistory(history, [], true);
    expect(history.past).toHaveLength(1);
    expect(undoHistory(history).present).toEqual([a, b]);
  });

  it("栈有上限，最旧的先丢", () => {
    let history = createHistory([]);
    for (let i = 0; i < 150; i++) history = pushHistory(history, [line(0, 0, i, i)]);
    expect(history.past).toHaveLength(100);
    expect(history.past[0]).toEqual([line(0, 0, 49, 49)]);
  });

  it("快捷键：Ctrl/Cmd+Z 撤销，加 Shift 或 Ctrl+Y 重做", () => {
    const key = (init: Partial<KeyboardEvent>) =>
      historyShortcut({ key: "z", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...init });
    expect(key({ ctrlKey: true })).toBe("undo");
    expect(key({ metaKey: true })).toBe("undo");
    expect(key({ metaKey: true, shiftKey: true, key: "Z" })).toBe("redo");
    expect(key({ ctrlKey: true, key: "y" })).toBe("redo");
    expect(key({})).toBeUndefined();
    expect(key({ ctrlKey: true, altKey: true })).toBeUndefined();
  });
});

describe("画板子会话的 anchor", () => {
  it("用前缀和普通消息 id 分开", () => {
    expect(boardAnchorId("main-1")).toBe("board:main-1");
  });
});

describe("导出", () => {
  it("画板是空的就不导出，免得把一张白纸发给模型", async () => {
    expect(await boardImage([])).toBeUndefined();
    expect(await boardImage([], { rect: { x: 0, y: 0, width: 1, height: 1 } })).toBeUndefined();
  });

  it("整块画板只导笔迹所在的范围，加一圈白边，不超出左右边界", () => {
    const bounds = inkBounds([line(0.02, 0.5, 0.9, 0.7), line(0.4, 1.1, 0.5, 1.3)]);
    expect(bounds?.x).toBe(0);
    expect(bounds?.y).toBeCloseTo(0.46);
    expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeCloseTo(0.94);
    expect((bounds?.y ?? 0) + (bounds?.height ?? 0)).toBeCloseTo(1.34);
    expect(inkBounds([])).toBeUndefined();
  });

  it("像素尺寸用同一个比例换算，宽高比和画板一致；太小的区域补白不拉伸", () => {
    expect(exportSize({ x: 0, y: 0, width: 1, height: 1.5 }, 840)).toEqual({ width: 840, height: 1260 });
    expect(exportSize({ x: 0.2, y: 0.2, width: 0.05, height: 0.05 }, 840)).toEqual({
      width: 160,
      height: 120,
    });
  });
});

describe("旧格式迁移", () => {
  it("旧笔迹（x、y 各自 0~1）换成以宽度为单位，y 按旧面板的高宽比放大，压力补固定值", () => {
    const [stroke] = migrateStrokes({
      strokes: [{ width: 2.6, points: [{ x: 0.5, y: 0.5 }, { x: 1, y: 1 }] }],
    });
    expect(stroke.width).toBe(2.6);
    expect(stroke.points[0]).toEqual({ x: 0.5, y: 0.9, p: FIXED_PRESSURE });
    expect(stroke.points[1]).toEqual({ x: 1, y: 1.8, p: FIXED_PRESSURE });
  });

  it("新格式原样返回", () => {
    const strokes = [line(0.1, 2.5, 0.5, 3)];
    expect(migrateStrokes({ version: 2, strokes })).toBe(strokes);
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

  it("记得画板最后一次保存的时间，没存过的是 undefined", async () => {
    const store = await openBoardStore(new IDBFactory());
    expect(await store.updatedAt("a")).toBeUndefined();

    const before = Date.now();
    await store.save("a", strokes);
    expect(await store.updatedAt("a")).toBeGreaterThanOrEqual(before);
    await store.clear("a");
    expect(await store.updatedAt("a")).toBeUndefined();
  });

  it("读到没有版本号的旧记录时迁移，保存后再读不会再迁一遍", async () => {
    const factory = new IDBFactory();
    const legacy = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open("asktolearn-board", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("boards", { keyPath: "id" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = legacy.transaction(["boards"], "readwrite");
    transaction.objectStore("boards").put({
      id: "old",
      updatedAt: 1,
      strokes: [{ width: 2.6, points: [{ x: 0.5, y: 0.5 }] }],
    });
    await new Promise((resolve) => (transaction.oncomplete = resolve));
    legacy.close();

    const store = await openBoardStore(factory);
    const migrated = await store.load("old");
    expect(migrated[0].points[0]).toEqual({ x: 0.5, y: 0.9, p: FIXED_PRESSURE });
    await store.save("old", migrated);
    expect(await store.load("old")).toEqual(migrated);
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

describe("boardSignature", () => {
  it("空画板是空串，加一笔、延长最后一笔、擦掉一笔都会变", () => {
    const a = line(0.1, 0.1, 0.2, 0.2);
    const b = line(0.3, 0.3, 0.4, 0.4);
    expect(boardSignature([])).toBe("");
    const seen = new Set([[a], [a, b], [b], [a, line(0.3, 0.3, 0.5, 0.5)]].map(boardSignature));
    expect(seen.size).toBe(4);
    expect(boardSignature([a, b])).toBe(boardSignature([a, b]));
  });
});
