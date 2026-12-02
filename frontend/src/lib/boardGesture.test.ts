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

  it("已经在滚的时候，手指再按下不接；笔例外", () => {
    const steps = play([
      down(1, "touch", 40, 40),
      down(2, "touch", 200, 200),
      down(3, "touch", 60, 60),
    ]);
    expect(steps[2].state.phase).toMatchObject({ kind: "pan", pointerId: 2 });
    expect(steps[2].actions).toEqual([]);
    // 指针记进去了，但滚动手势不变、也不会冒出第三笔。
    expect(steps[2].state.pointers).toHaveLength(3);

    // 手掌压出来的滚动挡不住笔：笔一落下就接着画，滚动停在那里。
    const pen = play([
      down(1, "touch", 40, 40),
      down(2, "touch", 200, 200),
      down(3, "pen", 60, 60),
    ]);
    expect(pen[2].state.phase).toMatchObject({ kind: "draw", pointerId: 3 });
    expect(kinds(pen[2])).toEqual(["startStroke"]);
  });
});

describe("笔尖短暂离屏之后的下一笔", () => {
  // iPad 上写「十」字就是这样：横写完了笔尖离屏，马上落下写竖，竖经常没反应。
  // 原因是抬手的事件晚于新的落笔（甚至根本没有），还常复用同一个指针 id。
  const at = (event: GestureEvent, timeStamp: number): GestureEvent =>
    ({ ...event, timeStamp }) as GestureEvent;

  it("抬笔、落笔按顺序到达：第二笔照常开始", () => {
    const steps = play([
      at(down(1, "pen", 40, 40), 0),
      at(move(1, "pen", 120, 40), 10),
      at(up(1, 120, 40), 20),
      at(down(1, "pen", 60, 40), 30),
      at(move(1, "pen", 60, 120), 40),
    ]);
    expect(kinds(steps[2])).toEqual(["commitStroke"]);
    expect(kinds(steps[3])).toEqual(["startStroke"]);
    expect(kinds(steps[4])).toEqual(["appendStroke"]);
    expect(steps[4].state.phase).toMatchObject({ kind: "draw", pointerId: 1 });
  });

  it("抬笔事件丢了就又落笔（同一个指针 id）：先把上一笔存下来，再起新的一笔", () => {
    const steps = play([
      at(down(1, "pen", 40, 40), 0),
      at(move(1, "pen", 120, 40), 10),
      // 笔尖离屏太快，pointerup 没来；下一笔复用同一个 id。
      at(down(1, "pen", 60, 40), 20),
      at(move(1, "pen", 60, 120), 30),
    ]);
    expect(kinds(steps[2])).toEqual(["commitStroke", "startStroke"]);
    const committed = steps[2].actions[0];
    expect(committed.type === "commitStroke" && committed.strokes).toHaveLength(1);
    // 横那一笔的点都在，没有被新的一笔盖掉。
    expect(committed.type === "commitStroke" && committed.strokes[0].points).toHaveLength(2);
    expect(kinds(steps[3])).toEqual(["appendStroke"]);
  });

  it("抬笔晚到（时间戳比新的落笔还早）：不结束刚起的一笔", () => {
    const steps = play([
      at(down(1, "pen", 40, 40), 0),
      at(move(1, "pen", 120, 40), 10),
      at(up(1, 120, 40), 15),
      at(down(1, "pen", 60, 40), 20),
      // 上一次按下的抬笔此刻才到。
      at(up(1, 120, 40), 16),
      at(move(1, "pen", 60, 120), 30),
      // 真正属于这一笔的抬笔。
      at(up(1, 60, 120), 40),
    ]);
    expect(steps[3].state.phase).toMatchObject({ kind: "draw", pointerId: 1 });
    // 晚到的那一下什么都不做，指针也还在。
    expect(kinds(steps[4])).toEqual([]);
    expect(steps[4].state.phase).toBe(steps[3].state.phase);
    expect(steps[4].state.pointers).toHaveLength(1);
    // 新的一笔照样接着画、照样存下来。
    expect(kinds(steps[5])).toEqual(["appendStroke"]);
    expect(kinds(steps[6])).toEqual(["commitStroke"]);
    const committed = steps[6].actions[0];
    expect(committed.type === "commitStroke" && committed.strokes[0].points).toHaveLength(2);
  });

  it("抬笔晚到、但属于别的指针（手掌）：只把那只手删掉，笔不停", () => {
    const steps = play([
      at(down(1, "pen", 40, 40), 0),
      at(up(1, 40, 40), 5),
      at(down(1, "pen", 60, 40), 20),
      // 手掌的 pointerup 晚到。
      at(up(9, 300, 300), 10),
    ]);
    expect(steps[1].state.pointers).toEqual([]);
    expect(steps[3].state.phase).toMatchObject({ kind: "draw", pointerId: 1 });
    expect(kinds(steps[3])).toEqual([]);
    expect(steps[3].state.pointers).toEqual([{ id: 1, type: "pen" }]);
  });

  it("取消晚到：不会把刚起的一笔丢掉", () => {
    const steps = play([
      at(down(1, "pen", 40, 40), 0),
      at(up(1, 40, 40), 5),
      at(down(1, "pen", 60, 40), 20),
      at({ type: "cancel", pointerId: 1 }, 10),
    ]);
    expect(steps[3].state.phase).toMatchObject({ kind: "draw", pointerId: 1 });
    expect(kinds(steps[3])).toEqual([]);
  });

  it("指针捕获被收走的晚到事件也不会删掉正在画的指针", () => {
    const steps = play([
      at(down(1, "pen", 40, 40), 0),
      at(up(1, 40, 40), 5),
      at(down(1, "pen", 60, 40), 20),
      at({ type: "release", pointerId: 1 }, 10),
    ]);
    expect(steps[3].state.pointers).toEqual([{ id: 1, type: "pen" }]);
  });

  it("没有时间戳的环境退回原来的顺序判断", () => {
    const steps = play([down(1, "pen", 40, 40), move(1, "pen", 40, 120), up(1, 40, 120)]);
    expect(kinds(steps[2])).toEqual(["commitStroke"]);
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
