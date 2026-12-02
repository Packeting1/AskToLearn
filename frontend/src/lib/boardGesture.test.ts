import { describe, expect, it } from "vitest";

import { FIXED_PRESSURE, PEN_WIDTH, type Stroke } from "./board";
import {
  type GestureContext,
  type GestureEvent,
  type GestureResult,
  type GestureState,
  initialGesture,
  reduceBoardGesture,
} from "./boardGesture";

/** 400 像素宽、视口在顶上的画板：屏幕坐标除以 400 就是画板坐标。 */
const WIDTH = 400;

function context(overrides: Partial<GestureContext> = {}): GestureContext {
  return {
    tool: "pen",
    strokes: [],
    scroll: 0,
    width: WIDTH,
    point: (clientX, clientY) => ({ x: clientX / WIDTH, y: clientY / WIDTH }),
    ...overrides,
  };
}

/**
 * 依次喂事件，返回每一步的新状态和动作。
 * 擦掉和存下的笔迹会像 BoardPanel 的 strokesRef 那样成为下一步的「当前笔迹」。
 */
function play(
  events: GestureEvent[],
  options: Partial<GestureContext> = {},
  state: GestureState = initialGesture(),
): GestureResult[] {
  const results: GestureResult[] = [];
  let current = state;
  let strokes = options.strokes ?? [];
  for (const event of events) {
    const result = reduceBoardGesture(current, event, context({ ...options, strokes }));
    for (const action of result.actions) {
      if (action.type === "erase" || action.type === "commitStroke") strokes = action.strokes;
    }
    current = result.state;
    results.push(result);
  }
  return results;
}

const down = (
  pointerId: number,
  pointerType = "pen",
  clientX = 40,
  clientY = 40,
  pressure = 0.5,
): GestureEvent => ({ type: "down", pointerId, pointerType, clientX, clientY, pressure });

const move = (
  pointerId: number,
  pointerType = "pen",
  clientX = 40,
  clientY = 40,
  pressure = 0.5,
): GestureEvent => ({ type: "move", pointerId, pointerType, clientX, clientY, pressure });

const up = (pointerId: number, clientX = 40, clientY = 40): GestureEvent => ({
  type: "up",
  pointerId,
  clientX,
  clientY,
});

const point = (x: number, y: number): Stroke => ({
  width: PEN_WIDTH,
  points: [{ x, y, p: FIXED_PRESSURE }],
});

const kinds = (result: GestureResult) => result.actions.map((action) => action.type);

describe("笔：落笔、补点、抬笔", () => {
  it("落笔新建一笔，抬笔整笔进撤销栈", () => {
    const steps = play([down(1, "pen", 40, 40, 0.6), up(1, 80, 80)]);
    const started = steps[0];
    expect(started.state.phase).toMatchObject({ kind: "draw", pointerId: 1 });
    expect(kinds(started)).toEqual(["startStroke"]);
    const first = started.state.phase.kind === "draw" ? started.state.phase.stroke : undefined;
    expect(first?.points).toEqual([{ x: 0.1, y: 0.1, p: 0.6 }]);

    const ended = steps[1];
    expect(ended.state.phase).toEqual({ kind: "idle" });
    expect(ended.state.pointers).toEqual([]);
    expect(kinds(ended)).toEqual(["commitStroke"]);
    const committed = ended.actions[0];
    expect(committed.type === "commitStroke" && committed.strokes).toHaveLength(1);
    // 抬笔的坐标不参与：笔迹停在最后一个 move 的点上。
    expect(committed.type === "commitStroke" && committed.strokes[0].points).toHaveLength(1);
  });

  it("点距太近的采样点直接丢掉，不重画", () => {
    const steps = play([
      down(1, "pen", 40, 40, 0.6),
      // 差 0.0018 个画板宽度，比阈值还近。
      move(1, "pen", 40.5, 40.5, 0.8),
    ]);
    expect(kinds(steps[1])).toEqual([]);
    expect(steps[1].state).toBe(steps[0].state);
  });

  it("合并掉的采样点也捡回来；压力由 inkPressure 逐点往前靠一半", () => {
    const steps = play([
      down(1, "pen", 40, 40, 0.2),
      {
        type: "move",
        pointerId: 1,
        pointerType: "pen",
        clientX: 80,
        clientY: 80,
        pressure: 0.9,
        samples: [
          // 离上一个点太近，丢。
          { clientX: 40.2, clientY: 40.2, pointerType: "pen", pressure: 0.9 },
          { clientX: 80, clientY: 80, pointerType: "pen", pressure: 0.9 },
        ],
      },
    ]);
    const appended = steps[1].actions[0];
    if (appended.type !== "appendStroke") throw new Error("应该有增量");
    expect(appended.stroke.points).toHaveLength(2);
    expect(appended.stroke.points[1].x).toBeCloseTo(0.2);
    // 0.2 + (0.9 - 0.2) / 2
    expect(appended.stroke.points[1].p).toBeCloseTo(0.55);
    expect(steps[1].state.phase.kind === "draw" && steps[1].state.phase.stroke).toBe(appended.stroke);
  });

  it("手指没有可信的压力，一律存固定值", () => {
    const steps = play([down(1, "touch", 40, 40, 0.93)]);
    const phase = steps[0].state.phase;
    expect(phase.kind === "draw" && phase.stroke.points[0].p).toBe(FIXED_PRESSURE);
  });
});

describe("笔用过之后的单指：轻点忽略、拖动滚动", () => {
  const tapped = () => play([down(1, "pen"), up(1), down(2, "touch", 100, 100)]);

  it("笔落过一次之后，单指落下只当作可能的轻点", () => {
    const steps = tapped();
    expect(steps[0].state.penSeen).toBe(true);
    expect(steps[2].state.phase).toMatchObject({ kind: "tap", pointerId: 2 });
    expect(kinds(steps[2])).toEqual([]);
  });

  it("手指没挪过阈值就不滚、也不落笔，抬起来什么都不发生", () => {
    const steps = play([
      down(1, "pen"),
      up(1),
      down(2, "touch", 100, 100),
      move(2, "touch", 103, 104),
      up(2),
    ]);
    expect(kinds(steps[3])).toEqual([]);
    expect(kinds(steps[4])).toEqual([]);
    expect(steps[4].state.phase).toEqual({ kind: "idle" });
  });

  it("拖过阈值改成滚动，从手指落下的地方算起", () => {
    const steps = play(
      [down(1, "pen"), up(1), down(2, "touch", 100, 100), move(2, "touch", 100, 180)],
      { scroll: 0.5 },
    );
    expect(steps[3].state.phase).toMatchObject({
      kind: "pan",
      pointerId: 2,
      startY: 100,
      startScroll: 0.5,
    });
    expect(steps[3].actions[0]).toEqual({ type: "scrollTo", scroll: 0.5 - 80 / WIDTH });
  });

  it("滚动开始前的半笔作废，且不记撤销点", () => {
    // 先画一笔（还没有抬笔），第二根手指落下就不该把这半笔留下来。
    const steps = play([down(1, "touch"), move(1, "touch", 40, 120), down(2, "touch", 200, 200)]);
    expect(steps[2].state.phase).toMatchObject({ kind: "pan", pointerId: 2 });
    expect(kinds(steps[2])).toEqual(["cancelStroke"]);
  });
});

describe("两指滚动", () => {
  it("第二根手指落下取消当前笔；滚动只认这根手指", () => {
    const steps = play([
      down(1, "touch", 40, 40),
      down(2, "touch", 200, 200),
      move(1, "touch", 40, 300),
      move(2, "touch", 200, 260),
      up(2),
    ]);
    expect(steps[0].state.phase.kind).toBe("draw");
    expect(kinds(steps[1])).toEqual(["cancelStroke"]);
    expect(steps[2].actions).toEqual([]);
    expect(steps[3].actions).toEqual([{ type: "scrollTo", scroll: -(260 - 200) / WIDTH }]);
    expect(steps[4].state.phase).toEqual({ kind: "idle" });

    // 整段里不能出现把半笔存下来的动作。
    const all = steps.flatMap(kinds);
    expect(all).not.toContain("commitStroke");
  });

  it("已经在滚的时候新按下的指针不接", () => {
    const steps = play([down(1, "touch", 40, 40), down(2, "touch", 200, 200), down(3, "pen", 60, 60)]);
    expect(steps[2].state.phase).toMatchObject({ kind: "pan", pointerId: 2 });
    expect(steps[2].actions).toEqual([]);
    // 指针记进去了，但滚动手势不变、也不会冒出第三笔。
    expect(steps[2].state.pointers).toHaveLength(3);
  });
});

describe("掌压", () => {
  it("笔在写的时候手指落下不改手势，也画不出第二笔", () => {
    const steps = play([
      down(1, "pen", 40, 40),
      move(1, "pen", 40, 120),
      down(2, "touch", 300, 300),
      move(2, "touch", 320, 340),
      up(2),
    ]);
    const drawing = steps[1].state.phase;
    expect(drawing.kind).toBe("draw");
    expect(kinds(steps[2])).toEqual([]);
    expect(steps[2].state.phase).toBe(drawing);
    expect(steps[2].state.pointers).toHaveLength(2);
    expect(kinds(steps[3])).toEqual([]);
    expect(kinds(steps[4])).toEqual([]);
    // 手掌抬起来之后笔还在画，抬笔时整笔照常存下来。
    expect(steps[1].state.phase).toBe(steps[4].state.phase);
  });

  it("别的手指抬起来不结束这一笔", () => {
    const steps = play([down(1, "pen", 40, 40), down(2, "touch", 300, 300), up(2)]);
    expect(steps[2].state.phase).toMatchObject({ kind: "draw", pointerId: 1 });
    expect(kinds(steps[2])).toEqual([]);
  });
});

describe("pointercancel", () => {
  it("取消半笔：丢掉、重画一次、不进撤销栈", () => {
    const steps = play([down(1, "pen", 40, 40), move(1, "pen", 40, 140), { type: "cancel", pointerId: 1 }]);
    expect(kinds(steps[2])).toEqual(["cancelStroke", "settleView"]);
    expect(steps[2].state.phase).toEqual({ kind: "idle" });
    expect(steps[2].state.pointers).toEqual([]);
    expect(steps.flatMap(kinds)).not.toContain("commitStroke");
  });

  it("滚动和框选被打断也只是收拾干净", () => {
    const steps = play([
      down(1, "touch", 40, 40),
      down(2, "touch", 200, 200),
      { type: "cancel", pointerId: 2 },
    ]);
    expect(kinds(steps[2])).toEqual(["settleView"]);
    expect(steps[2].state.phase).toEqual({ kind: "idle" });
    expect(steps[2].state.pointers).toEqual([{ id: 1, type: "touch" }]);
  });

  it("滚动 / 轻点归某一只手指：别的指针被取消不打断它", () => {
    const steps = play([
      down(1, "touch", 40, 40),
      down(2, "touch", 200, 200),
      // 第三根手指（手掌）被系统收走。
      down(3, "touch", 380, 380),
      { type: "cancel", pointerId: 3 },
    ]);
    expect(steps[3].state.phase).toMatchObject({ kind: "pan", pointerId: 2 });
    expect(steps[3].state.pointers).toEqual([
      { id: 1, type: "touch" },
      { id: 2, type: "touch" },
    ]);
    expect(kinds(steps[3])).toEqual([]);
  });

  it("指针捕获被系统收走时只删掉指针，不算取消", () => {
    const steps = play([down(1, "pen", 40, 40), { type: "release", pointerId: 1 }]);
    expect(steps[1].state.pointers).toEqual([]);
    expect(steps[1].state.phase.kind).toBe("draw");
    expect(kinds(steps[1])).toEqual([]);
  });
});

describe("框选", () => {
  it("拖开了才给框，太小当手抖丢掉", () => {
    const steps = play([down(1, "mouse", 40, 40), up(1, 45, 45)], { tool: "select" });
    expect(kinds(steps[0])).toEqual(["selection"]);
    expect(steps[0].actions[0]).toEqual({ type: "selection", rect: undefined });
    expect(kinds(steps[1])).toEqual(["selection"]);
    expect(steps[1].actions[0]).toEqual({ type: "selection", rect: undefined });
    expect(steps[1].state.phase).toEqual({ kind: "idle" });
  });

  it("拖动过程中实时更新框，抬笔落定", () => {
    const steps = play(
      [down(1, "mouse", 40, 40), move(1, "mouse", 240, 240), up(1, 240, 280)],
      { tool: "select" },
    );
    expect(steps[1].actions[0]).toEqual({
      type: "selection",
      rect: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 },
    });
    expect(steps[2].actions[0]).toEqual({
      type: "selection",
      rect: { x: 0.1, y: 0.1, width: 0.5, height: 0.6 },
    });
  });
});

describe("橡皮", () => {
  const strokes = [point(0.1, 0.1), point(0.5, 0.5)];

  it("一次拖动擦掉好几笔，只记一个撤销点", () => {
    const steps = play(
      [
        down(1, "mouse", 40, 40),
        move(1, "mouse", 200, 200),
        // 这里什么都没碰到：不该再记一步。
        move(1, "mouse", 380, 380),
        up(1, 380, 380),
      ],
      { tool: "eraser", strokes },
    );
    expect(steps[0].actions).toEqual([
      { type: "erase", strokes: [point(0.5, 0.5)], amend: false },
    ]);
    expect(steps[1].actions).toEqual([{ type: "erase", strokes: [], amend: true }]);
    expect(steps[2].actions).toEqual([]);
    expect(steps[3].actions).toEqual([{ type: "settleView" }]);
    expect(steps.flatMap(kinds)).not.toContain("commitStroke");
  });

  it("第一下没碰到、第二下才擦到，第一次擦除仍然是新的一步", () => {
    const steps = play(
      [down(1, "mouse", 380, 380), move(1, "mouse", 200, 200)],
      { tool: "eraser", strokes },
    );
    expect(steps[0].actions).toEqual([]);
    expect(steps[1].actions).toEqual([
      { type: "erase", strokes: [point(0.1, 0.1)], amend: false },
    ]);
  });

  it("橡皮的判定沿用 eraseStrokes（容差以内整笔删掉，不是切一段）", () => {
    const line: Stroke = {
      width: PEN_WIDTH,
      points: [
        { x: 0.2, y: 0.2, p: FIXED_PRESSURE },
        { x: 0.8, y: 0.2, p: FIXED_PRESSURE },
      ],
    };
    const steps = play([down(1, "mouse", 200, 85)], { tool: "eraser", strokes: [line] });
    expect(steps[0].actions).toEqual([{ type: "erase", strokes: [], amend: false }]);
  });
});

describe("滚轮", () => {
  it("滚轮作废半笔再滚，两者都不进撤销栈", () => {
    const steps = play([
      down(1, "pen", 40, 40),
      move(1, "pen", 40, 140),
      { type: "wheel", delta: 0.25 },
    ]);
    expect(kinds(steps[2])).toEqual(["cancelStroke", "scrollTo"]);
    expect(steps[2].actions[1]).toEqual({ type: "scrollTo", scroll: 0.25 });
    expect(steps[2].state.phase).toEqual({ kind: "idle" });
  });

  it("没在画的时候滚轮只滚，不改手势", () => {
    const steps = play([{ type: "wheel", delta: -0.5 }], { scroll: 1 });
    expect(steps[0].actions).toEqual([{ type: "scrollTo", scroll: 0.5 }]);
    expect(steps[0].state.phase).toEqual({ kind: "idle" });
  });
});

describe("状态不被就地改动", () => {
  it("每一步都换一份新状态，旧的那份留给撤销和重画", () => {
    const start = initialGesture();
    const steps = play([down(1, "pen", 40, 40), move(1, "pen", 40, 140), up(1, 40, 140)], {}, start);
    expect(start).toEqual({ pointers: [], penSeen: false, phase: { kind: "idle" } });
    expect(steps[0].state).not.toBe(start);
    expect(steps[1].state).not.toBe(steps[0].state);
    expect(steps[2].state).not.toBe(steps[1].state);
  });
});
