/**
 * 画板的指针手势：落笔、橡皮、框选、两指滚动、单指滚动和取消。
 *
 * 这里只有纯函数：给当前状态和一次指针事件，返回新状态和要执行的动作。
 * 屏幕坐标怎么换算成画板坐标、动作怎么落到画布和撤销栈上，都由调用方（BoardPanel）做；
 * 这里不碰 DOM、画布和 React，所以每条规则都能直接测。
 */

import {
  type BoardPoint,
  type BoardRect,
  type BoardTool,
  PEN_WIDTH,
  type Stroke,
  type Vec,
  eraseStrokes,
  inkPressure,
  normalizeRect,
} from "./board";
import { dragScroll } from "./boardView";

/** 两个采样点离得比这近（以画板宽度为单位）就当没动，免得手抖攒出一堆点。 */
export const MIN_POINT_DISTANCE = 0.002;
/** 用过笔之后，单指拖动超过这么多像素才算滚动，轻点还是忽略。 */
export const TAP_SLOP_PX = 8;
/** 框选小于这个面积（画板宽度的平方）就当手抖点了一下，不弹「就用这块」。 */
export const MIN_SELECTION_AREA = 0.002;

/** 按在画板上的指针：只留判断两指和掌压要用的信息。 */
export interface GesturePointer {
  id: number;
  type: string;
}

/**
 * 当前手势：
 * - draw / erase / select 是这一个指针占住了画板，别的指针插不进来；
 * - pan 是两指（或笔用过之后的单指拖动）在滚；
 * - tap 是笔用过之后单指刚落下、还可能是轻点。
 */
export type GesturePhase =
  | { kind: "idle" }
  | { kind: "draw"; pointerId: number; stroke: Stroke }
  | { kind: "erase"; pointerId: number; erased: boolean }
  | { kind: "select"; pointerId: number; start: Vec }
  | { kind: "pan"; pointerId: number; startY: number; startScroll: number }
  | { kind: "tap"; pointerId: number; x: number; y: number };

export interface GestureState {
  /** 按下的指针，按落下的顺序。 */
  pointers: readonly GesturePointer[];
  /** 用过触控笔之后，手指（手掌）碰到画板不再落笔，跟备忘录的「只用 Apple Pencil 绘画」一样。 */
  penSeen: boolean;
  phase: GesturePhase;
}

export function initialGesture(): GestureState {
  return { pointers: [], penSeen: false, phase: { kind: "idle" } };
}

/** 一笔的合并输入：笔每秒上报很多次，浏览器会合并掉一部分，调用方把合并的也捞出来。 */
export interface GestureSample {
  clientX: number;
  clientY: number;
  pointerType: string;
  pressure: number;
}

export type GestureEvent =
  | {
      type: "down";
      pointerId: number;
      pointerType: string;
      clientX: number;
      clientY: number;
      pressure: number;
    }
  | {
      type: "move";
      pointerId: number;
      pointerType: string;
      clientX: number;
      clientY: number;
      pressure: number;
      /** 被浏览器合并掉的中间采样点；没有就只用这一条事件自己。 */
      samples?: readonly GestureSample[];
    }
  | { type: "up"; pointerId: number; clientX: number; clientY: number }
  | { type: "cancel"; pointerId: number }
  /** 指针捕获被系统收走（老 Safari、合成事件）：只从按下的列表里删掉。 */
  | { type: "release"; pointerId: number }
  /** 滚轮 / 触控板，已换算成画板坐标的增量。 */
  | { type: "wheel"; delta: number };

/**
 * 事件外面要知道的东西：都是数据，`point` 由调用方按画布尺寸和视口偏移给出。
 */
export interface GestureContext {
  /** 当前工具，只有落笔要区分。 */
  tool: BoardTool;
  /** 当前笔迹：橡皮要算碰到哪几笔。 */
  strokes: readonly Stroke[];
  /** 视口顶部（画板单位）。 */
  scroll: number;
  /** 画布宽度（像素）：手指拖动换算成画板坐标用。 */
  width: number;
  /** 屏幕坐标换算成画板坐标（含视口偏移）。 */
  point: (clientX: number, clientY: number) => Vec;
}

export type GestureAction =
  /** 起一笔：调用方从第 0 段开始画。 */
  | { type: "startStroke"; stroke: Stroke }
  /** 这一笔又多了一段：接着上次的位置增量画。 */
  | { type: "appendStroke"; stroke: Stroke }
  /** 正常抬笔：整笔进撤销栈。 */
  | { type: "commitStroke"; strokes: Stroke[] }
  /** 半笔作废（取消、滚动、滚轮），不进撤销栈。 */
  | { type: "cancelStroke" }
  /** 橡皮擦掉了笔迹；amend 为真时并进这一次拖动已经在撤销栈里的那一步。 */
  | { type: "erase"; strokes: Stroke[]; amend: boolean }
  /** 框选框的位置；`undefined` 是收起来。 */
  | { type: "selection"; rect: BoardRect | undefined }
  | { type: "scrollTo"; scroll: number }
  /** 拖动结束、笔迹变少，视口可以重新夹回合法范围了。 */
  | { type: "settleView" };

export interface GestureResult {
  state: GestureState;
  actions: GestureAction[];
}

/** 笔 / 橡皮 / 框选正在进行：这时不能夹视口，不然手指下面会跳。 */
export function isDrawing(phase: GesturePhase): boolean {
  return phase.kind === "draw" || phase.kind === "erase" || phase.kind === "select";
}

function addPointer(
  pointers: readonly GesturePointer[],
  id: number,
  type: string,
): readonly GesturePointer[] {
  return [...pointers.filter((pointer) => pointer.id !== id), { id, type }];
}

function removePointer(pointers: readonly GesturePointer[], id: number): readonly GesturePointer[] {
  return pointers.filter((pointer) => pointer.id !== id);
}

function idle(state: GestureState, pointers = state.pointers): GestureState {
  return { ...state, pointers, phase: { kind: "idle" } };
}

/** 改成滚动：刚才那一笔作废（不记撤销点），橡皮、框选一起放下。 */
function startPan(
  state: GestureState,
  pointerId: number,
  startY: number,
  scroll: number,
): GestureResult {
  const actions: GestureAction[] = state.phase.kind === "draw" ? [{ type: "cancelStroke" }] : [];
  return {
    state: { ...state, phase: { kind: "pan", pointerId, startY, startScroll: scroll } },
    actions,
  };
}

/** 橡皮：真擦掉东西才记一步，第一次新记、之后并进同一步（一次拖动撤销时一起回来）。 */
function eraseAt(state: GestureState, point: Vec, context: GestureContext): GestureResult {
  const phase = state.phase;
  if (phase.kind !== "erase") return { state, actions: [] };
  const strokes = eraseStrokes([...context.strokes], point);
  if (strokes.length === context.strokes.length) return { state, actions: [] };
  return {
    state: { ...state, phase: { ...phase, erased: true } },
    actions: [{ type: "erase", strokes, amend: phase.erased }],
  };
}

function down(
  state: GestureState,
  event: Extract<GestureEvent, { type: "down" }>,
  context: GestureContext,
): GestureResult {
  let next: GestureState = {
    ...state,
    pointers: addPointer(state.pointers, event.pointerId, event.pointerType),
  };
  // 已经在滚了：这一指不接，免得滚动中途冒出一笔。
  if (state.phase.kind === "pan") return { state: next, actions: [] };
  if (event.pointerType === "pen") next = { ...next, penSeen: true };
  if (event.pointerType === "touch") {
    // 笔正在写时手掌落下不改手势。
    if (next.pointers.some((pointer) => pointer.type === "pen")) return { state: next, actions: [] };
    // 第二根手指落下：改成滚动，刚才那一笔作废。
    if (next.pointers.length >= 2) {
      return startPan(next, event.pointerId, event.clientY, context.scroll);
    }
    // 用过笔之后，单指先当成可能的轻点；拖过阈值才转成滚动。
    if (next.penSeen) {
      return {
        state: {
          ...next,
          phase: { kind: "tap", pointerId: event.pointerId, x: event.clientX, y: event.clientY },
        },
        actions: [],
      };
    }
  }
  const point = context.point(event.clientX, event.clientY);
  if (context.tool === "select") {
    return {
      state: { ...next, phase: { kind: "select", pointerId: event.pointerId, start: point } },
      actions: [{ type: "selection", rect: undefined }],
    };
  }
  if (context.tool === "eraser") {
    return eraseAt(
      { ...next, phase: { kind: "erase", pointerId: event.pointerId, erased: false } },
      point,
      context,
    );
  }
  const stroke: Stroke = {
    width: PEN_WIDTH,
    points: [{ ...point, p: inkPressure(event.pointerType, event.pressure) }],
  };
  return {
    state: { ...next, phase: { kind: "draw", pointerId: event.pointerId, stroke } },
    actions: [{ type: "startStroke", stroke }],
  };
}

function move(
  state: GestureState,
  event: Extract<GestureEvent, { type: "move" }>,
  context: GestureContext,
): GestureResult {
  const phase = state.phase;
  if (phase.kind === "pan") {
    if (event.pointerId !== phase.pointerId) return { state, actions: [] };
    return {
      state,
      actions: [
        {
          type: "scrollTo",
          scroll: dragScroll(phase.startScroll, phase.startY, event.clientY, context.width),
        },
      ],
    };
  }
  if (phase.kind === "tap") {
    if (event.pointerId !== phase.pointerId) return { state, actions: [] };
    if (Math.hypot(event.clientX - phase.x, event.clientY - phase.y) < TAP_SLOP_PX) {
      return { state, actions: [] };
    }
    // 拖过阈值：从手指落下的地方开始滚，不是从这一刻。
    const startScroll = context.scroll;
    return {
      state: {
        ...state,
        phase: { kind: "pan", pointerId: phase.pointerId, startY: phase.y, startScroll },
      },
      actions: [
        { type: "scrollTo", scroll: dragScroll(startScroll, phase.y, event.clientY, context.width) },
      ],
    };
  }
  // 手写时别的手掌事件不能插进来。
  if (
    (phase.kind === "draw" || phase.kind === "erase" || phase.kind === "select") &&
    event.pointerId !== phase.pointerId
  ) {
    return { state, actions: [] };
  }
  // 两指以上只在滚动，不再落笔；笔仍然只认自己的指针。
  if (state.pointers.length > 1 && event.pointerType === "touch") return { state, actions: [] };
  if (phase.kind === "idle") return { state, actions: [] };
  const point = context.point(event.clientX, event.clientY);
  if (phase.kind === "erase") return eraseAt(state, point, context);
  if (phase.kind === "select") {
    return { state, actions: [{ type: "selection", rect: normalizeRect(phase.start, point) }] };
  }
  const samples = event.samples?.length
    ? event.samples
    : [
        {
          clientX: event.clientX,
          clientY: event.clientY,
          pointerType: event.pointerType,
          pressure: event.pressure,
        },
      ];
  const points = phase.stroke.points;
  let last = points[points.length - 1];
  if (!last) return { state, actions: [] };
  const added: BoardPoint[] = [];
  for (const sample of samples) {
    const nextPoint = context.point(sample.clientX, sample.clientY);
    if (Math.hypot(nextPoint.x - last.x, nextPoint.y - last.y) < MIN_POINT_DISTANCE) continue;
    last = { ...nextPoint, p: inkPressure(sample.pointerType, sample.pressure, last.p) };
    added.push(last);
  }
  // 点离得太近就什么都不加：不重画、不重渲染。
  if (added.length === 0) return { state, actions: [] };
  const stroke: Stroke = { ...phase.stroke, points: [...points, ...added] };
  return {
    state: { ...state, phase: { ...phase, stroke } },
    actions: [{ type: "appendStroke", stroke }],
  };
}

function up(
  state: GestureState,
  event: Extract<GestureEvent, { type: "up" }>,
  context: GestureContext,
): GestureResult {
  const pointers = removePointer(state.pointers, event.pointerId);
  const phase = state.phase;
  if (phase.kind === "pan" || phase.kind === "tap") {
    const done = phase.pointerId === event.pointerId;
    return { state: done ? idle(state, pointers) : { ...state, pointers }, actions: [] };
  }
  if (phase.kind === "idle") return { state: { ...state, pointers }, actions: [] };
  if (phase.pointerId !== event.pointerId) return { state: { ...state, pointers }, actions: [] };
  if (phase.kind === "erase") {
    // 拖动时笔迹一直在变，抬笔之后再夹视口。
    return { state: idle(state, pointers), actions: [{ type: "settleView" }] };
  }
  if (phase.kind === "select") {
    const rect = normalizeRect(phase.start, context.point(event.clientX, event.clientY));
    // 手一抖点一下就留个框，太小了直接丢掉。
    const picked = rect.width * rect.height < MIN_SELECTION_AREA ? undefined : rect;
    return { state: idle(state, pointers), actions: [{ type: "selection", rect: picked }] };
  }
  return {
    state: idle(state, pointers),
    actions: [{ type: "commitStroke", strokes: [...context.strokes, phase.stroke] }],
  };
}

/** 系统手势、掌压或 Pencil 工具栏打断了这一笔：丢掉半笔，不要当成正常抬笔存下来。 */
function cancel(
  state: GestureState,
  event: Extract<GestureEvent, { type: "cancel" }>,
): GestureResult {
  const phase = state.phase;
  const pointers = removePointer(state.pointers, event.pointerId);
  // 滚动 / 轻点归某一只手指：别的指针（手掌）被系统收走不该打断它。
  if ((phase.kind === "pan" || phase.kind === "tap") && phase.pointerId !== event.pointerId) {
    return { state: { ...state, pointers }, actions: [] };
  }
  const actions: GestureAction[] = phase.kind === "draw" ? [{ type: "cancelStroke" }] : [];
  return { state: idle(state, pointers), actions: [...actions, { type: "settleView" }] };
}

function wheel(
  state: GestureState,
  event: Extract<GestureEvent, { type: "wheel" }>,
  context: GestureContext,
): GestureResult {
  const actions: GestureAction[] = [];
  let phase = state.phase;
  if (phase.kind === "draw") {
    phase = { kind: "idle" };
    actions.push({ type: "cancelStroke" });
  }
  actions.push({ type: "scrollTo", scroll: context.scroll + event.delta });
  return { state: { ...state, phase }, actions };
}

/** 一次指针事件：算出新状态和要执行的动作。纯函数，不碰 DOM。 */
export function reduceBoardGesture(
  state: GestureState,
  event: GestureEvent,
  context: GestureContext,
): GestureResult {
  switch (event.type) {
    case "down":
      return down(state, event, context);
    case "move":
      return move(state, event, context);
    case "up":
      return up(state, event, context);
    case "cancel":
      return cancel(state, event);
    case "release":
      return {
        state: { ...state, pointers: removePointer(state.pointers, event.pointerId) },
        actions: [],
      };
    case "wheel":
      return wheel(state, event, context);
  }
}
