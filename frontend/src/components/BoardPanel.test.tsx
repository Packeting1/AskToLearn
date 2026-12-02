// @vitest-environment happy-dom
import { act, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FIXED_PRESSURE, type Stroke } from "../lib/board";
import { QUIET_MS } from "../hooks/useBoardWatcher";
import { BoardPanel } from "./BoardPanel";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const glanceMock = vi.hoisted(() => vi.fn());
const imageMock = vi.hoisted(() => vi.fn());
const signatureMock = vi.hoisted(() => vi.fn());
vi.mock("../lib/api", () => ({ boardGlance: glanceMock }));
vi.mock("../lib/images", () => ({ toBase64: async () => "QQ==" }));
vi.mock("../lib/board", async (original) => {
  const actual = await original<typeof import("../lib/board")>();
  signatureMock.mockImplementation(actual.boardSignature);
  return { ...actual, boardImage: imageMock, boardSignature: signatureMock };
});

const strokes: Stroke[] = [{ width: 2.6, points: [{ x: 0.1, y: 0.1, p: FIXED_PRESSURE }] }];

let host: HTMLElement;
let root: Root;

class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  glanceMock.mockResolvedValue("第二步符号错了");
  imageMock.mockResolvedValue(new File(["x"], "画板.png", { type: "image/png" }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function props(overrides: Partial<Parameters<typeof BoardPanel>[0]> = {}) {
  return {
    strokes,
    sessions: [],
    onOpenChild: () => {},
    onStrokes: () => {},
    onAskBoard: () => {},
    attachBoard: false,
    onAttachBoard: () => {},
    canWatch: true,
    watchBoard: true,
    onWatchBoard: () => {},
    glanceQuietMs: QUIET_MS,
    glanceMinGapMs: 60_000,
    busy: false,
    getQuestion: () => "求极限",
    getGlanceContext: () => "学生：求极限\nAI：答案是 1",
    onAskNote: () => {},
    mode: "side" as const,
    canToggleMode: true,
    onToggleMode: () => {},
    getReference: () => undefined,
    onAskAI: () => {},
    onClose: () => {},
    ...overrides,
  };
}

function render(overrides: Partial<Parameters<typeof BoardPanel>[0]> = {}) {
  act(() => root.render(<BoardPanel {...props(overrides)} />));
}

const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((item) => item.textContent?.replace(/\s/g, "") === label);
const ariaButton = (label: string) => host.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;

/** happy-dom 没有排版：给画布一个固定的位置和尺寸，屏幕坐标才有意义。 */
function canvasOf(): HTMLCanvasElement {
  const canvas = host.querySelector("canvas.board-canvas") as HTMLCanvasElement;
  canvas.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      width: 400,
      height: 300,
      right: 400,
      bottom: 300,
      x: 0,
      y: 0,
      toJSON() {},
    }) as DOMRect;
  Object.defineProperty(canvas, "clientWidth", { configurable: true, value: 400 });
  return canvas;
}

const pointer = (type: string, init: PointerEventInit) =>
  new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: "pen", ...init });

const send = (canvas: HTMLCanvasElement, event: PointerEvent) =>
  act(() => {
    canvas.dispatchEvent(event);
  });

/** 给事件一个指定的时间戳：iPad 上「晚到的抬笔」只能靠它认出来。 */
function stamped<T extends Event>(event: T, timeStamp: number): T {
  Object.defineProperty(event, "timeStamp", { value: timeStamp, configurable: true });
  return event;
}

const fire = (element: Element, event: Event) =>
  act(() => {
    element.dispatchEvent(event);
  });

/** 一次 pointer 按下 + 抬起，不带 click：iPad 上第一下常常根本没有 click。 */
const tap = (element: Element, init: PointerEventInit = {}) => {
  fire(element, pointer("pointerdown", { pointerId: 3, ...init }));
  fire(element, pointer("pointerup", { pointerId: 3, ...init }));
};

/** 指针交互之后浏览器补发的那次 click（`detail` 大于 0）。 */
const pointerClick = () => new MouseEvent("click", { bubbles: true, detail: 1 });

describe("BoardPanel 的指针手势", () => {
  /** 和 App 一样把笔迹接回去：画板每次交出来的成为下一次的输入。 */
  function Harness({ onStrokes }: { onStrokes: (next: Stroke[]) => void }) {
    const [list, setList] = useState<Stroke[]>([]);
    return (
      <BoardPanel
        {...props({
          strokes: list,
          onStrokes: (next) => {
            setList(next);
            onStrokes(next);
          },
        })}
      />
    );
  }

  it("笔落下、移动、抬起：整笔交给外面，撤销可用", () => {
    const onStrokes = vi.fn();
    act(() => root.render(<Harness onStrokes={onStrokes} />));
    const canvas = canvasOf();
    send(canvas, pointer("pointerdown", { clientX: 40, clientY: 40, pressure: 0.6 }));
    send(canvas, pointer("pointermove", { clientX: 40, clientY: 120, pressure: 0.6 }));
    // 还没抬笔，画板里不该有已经存下的笔迹。
    expect(onStrokes).not.toHaveBeenCalled();
    send(canvas, pointer("pointerup", { clientX: 40, clientY: 120 }));

    expect(onStrokes).toHaveBeenCalledTimes(1);
    const next = onStrokes.mock.calls[0][0] as Stroke[];
    expect(next).toHaveLength(1);
    expect(next[0].points).toHaveLength(2);
    expect(next[0].points[1].y).toBeCloseTo(0.3);
    expect(ariaButton("撤销")?.disabled).toBe(false);
  });

  it("pointercancel：半笔丢掉，不进撤销栈", () => {
    const onStrokes = vi.fn();
    act(() => root.render(<Harness onStrokes={onStrokes} />));
    const canvas = canvasOf();
    send(canvas, pointer("pointerdown", { clientX: 40, clientY: 40, pressure: 0.6 }));
    send(canvas, pointer("pointermove", { clientX: 40, clientY: 120, pressure: 0.6 }));
    send(canvas, pointer("pointercancel", {}));
    send(canvas, pointer("pointerup", { clientX: 40, clientY: 120 }));

    expect(onStrokes).not.toHaveBeenCalled();
    expect(ariaButton("撤销")?.disabled).toBe(true);
  });

  it("第二根手指落下：当前笔作废，改成滚动", () => {
    const onStrokes = vi.fn();
    render({ strokes: [], onStrokes });
    const canvas = canvasOf();
    send(canvas, pointer("pointerdown", { pointerId: 1, pointerType: "touch", clientX: 40 }));
    send(canvas, pointer("pointerdown", { pointerId: 2, pointerType: "touch", clientY: 200 }));
    send(canvas, pointer("pointermove", { pointerId: 2, pointerType: "touch", clientY: 260 }));
    send(canvas, pointer("pointerup", { pointerId: 1, pointerType: "touch" }));
    send(canvas, pointer("pointerup", { pointerId: 2, pointerType: "touch" }));

    expect(onStrokes).not.toHaveBeenCalled();
  });

  it("笔尖短暂离屏、抬笔事件丢了：再落下照样能画，两笔都在", () => {
    const onStrokes = vi.fn();
    act(() => root.render(<Harness onStrokes={onStrokes} />));
    const canvas = canvasOf();
    // 横。
    send(canvas, pointer("pointerdown", { clientX: 40, clientY: 40, pressure: 0.6 }));
    send(canvas, pointer("pointermove", { clientX: 120, clientY: 40, pressure: 0.6 }));
    // 笔尖离屏太快，pointerup 根本没来；下一笔还是同一个指针 id。
    send(canvas, pointer("pointerdown", { clientX: 60, clientY: 40, pressure: 0.6 }));
    // 先把横那笔存下来。
    expect(onStrokes).toHaveBeenCalledTimes(1);
    expect(onStrokes.mock.calls[0][0] as Stroke[]).toHaveLength(1);
    // 竖照样画得出来。
    send(canvas, pointer("pointermove", { clientX: 60, clientY: 120, pressure: 0.6 }));
    send(canvas, pointer("pointerup", { clientX: 60, clientY: 120 }));
    expect(onStrokes).toHaveBeenCalledTimes(2);
    const next = onStrokes.mock.calls[1][0] as Stroke[];
    expect(next).toHaveLength(2);
    expect(next[1].points).toHaveLength(2);
  });

  it("上一次按下的抬笔晚到：不会把刚起的一笔掐掉", () => {
    const onStrokes = vi.fn();
    act(() => root.render(<Harness onStrokes={onStrokes} />));
    const canvas = canvasOf();
    send(canvas, stamped(pointer("pointerdown", { clientX: 40, clientY: 40 }), 100));
    // 新的一笔已经开始了，上一次按下的抬笔此刻才到（时间戳比落笔还早）。
    send(canvas, stamped(pointer("pointerup", { clientX: 120, clientY: 40 }), 90));
    send(canvas, stamped(pointer("pointermove", { clientX: 60, clientY: 120 }), 110));
    send(canvas, stamped(pointer("pointerup", { clientX: 60, clientY: 120 }), 120));

    expect(onStrokes).toHaveBeenCalledTimes(1);
    const saved = onStrokes.mock.calls[0][0] as Stroke[];
    expect(saved).toHaveLength(1);
    // 晚到的那一下没把这一笔提前收掉：两个点（落笔 + 移动）都在。
    expect(saved[0].points).toHaveLength(2);
  });
});

describe("BoardPanel 快速换笔画的真机事件顺序", () => {
  function Harness({ onStrokes }: { onStrokes: (next: Stroke[]) => void }) {
    const [list, setList] = useState<Stroke[]>([]);
    return (
      <BoardPanel
        {...props({
          strokes: list,
          onStrokes: (next) => {
            setList(next);
            onStrokes(next);
          },
        })}
      />
    );
  }

  const down = (x: number, y: number, init: PointerEventInit = {}) =>
    pointer("pointerdown", { clientX: x, clientY: y, pressure: 0.5, buttons: 1, ...init });
  const move = (x: number, y: number, init: PointerEventInit = {}) =>
    pointer("pointermove", { clientX: x, clientY: y, pressure: 0.5, buttons: 1, ...init });
  const up = (x: number, y: number, init: PointerEventInit = {}) =>
    pointer("pointerup", { clientX: x, clientY: y, ...init });
  const hover = (x: number, y: number) =>
    pointer("pointermove", { clientX: x, clientY: y, pressure: 0, buttons: 0 });

  function setup() {
    const onStrokes = vi.fn();
    act(() => root.render(<Harness onStrokes={onStrokes} />));
    const last = () => onStrokes.mock.calls[onStrokes.mock.calls.length - 1]?.[0] as Stroke[] | undefined;
    return { canvas: canvasOf(), onStrokes, last };
  }

  it("抬笔后马上落笔，两件事在同一次 React 提交里：两笔都在", () => {
    const { canvas, last } = setup();
    act(() => {
      canvas.dispatchEvent(down(40, 40));
      canvas.dispatchEvent(move(120, 40));
      canvas.dispatchEvent(up(120, 40));
      canvas.dispatchEvent(down(80, 10));
      canvas.dispatchEvent(move(80, 90));
      canvas.dispatchEvent(up(80, 90));
    });
    expect(last()).toHaveLength(2);
    expect(last()?.[1].points).toHaveLength(2);
  });

  it("上一笔抬起引发的更新夹在新一笔中间才到：新一笔不丢", () => {
    const { canvas, last } = setup();
    send(canvas, down(40, 40));
    send(canvas, move(120, 40));
    act(() => {
      canvas.dispatchEvent(up(120, 40));
      canvas.dispatchEvent(down(80, 10));
    });
    send(canvas, move(80, 90));
    send(canvas, up(80, 90));
    expect(last()).toHaveLength(2);
    expect(last()?.[1].points[1].y).toBeCloseTo(0.225);
  });

  it.each([1, 2])("没有 pointerup，新的 pointerdown 用指针 %i：先收下上一笔再起新笔", (id) => {
    const { canvas, last } = setup();
    send(canvas, down(40, 40));
    send(canvas, move(120, 40));
    send(canvas, down(80, 10, { pointerId: id }));
    send(canvas, move(80, 90, { pointerId: id }));
    send(canvas, up(80, 90, { pointerId: id }));
    expect(last()).toHaveLength(2);
    expect(last()?.[0].points).toHaveLength(2);
    expect(last()?.[1].points).toHaveLength(2);
  });

  it("上一次按下的抬笔和 lostpointercapture 都晚于新落笔：不掐断新的一笔", () => {
    const { canvas, last } = setup();
    send(canvas, stamped(down(40, 40), 100));
    send(canvas, stamped(move(120, 40), 110));
    send(canvas, stamped(down(80, 10), 150));
    send(canvas, stamped(up(120, 40), 120));
    send(canvas, stamped(new PointerEvent("lostpointercapture", { pointerId: 1, pointerType: "pen" }), 160));
    send(canvas, stamped(move(80, 90), 170));
    send(canvas, stamped(up(80, 90), 180));
    expect(last()).toHaveLength(2);
    expect(last()?.[1].points).toHaveLength(2);
  });

  it("抬笔后悬停的 pointermove 不会接到上一笔上，再落笔照常", () => {
    const { canvas, last } = setup();
    send(canvas, down(40, 40));
    send(canvas, move(120, 40));
    send(canvas, up(120, 40));
    send(canvas, hover(100, 20));
    send(canvas, hover(80, 10));
    send(canvas, down(80, 10));
    send(canvas, move(80, 90));
    send(canvas, up(80, 90));
    expect(last()).toHaveLength(2);
    expect(last()?.[0].points).toHaveLength(2);
    expect(last()?.[1].points).toHaveLength(2);
  });

  it("上一笔的 pointercancel 夹在中间：半笔丢掉，下一笔照常", () => {
    const { canvas, last } = setup();
    send(canvas, down(40, 40));
    send(canvas, move(120, 40));
    send(canvas, pointer("pointercancel", {}));
    send(canvas, down(80, 10));
    send(canvas, move(80, 90));
    send(canvas, up(80, 90));
    expect(last()).toHaveLength(1);
    expect(last()?.[0].points).toHaveLength(2);
  });

  it("连续快速写「十」「干」「田」：每一笔都记下，笔画之间不连", () => {
    const { canvas, last } = setup();
    const writing: Array<Array<[number, number]>> = [
      [[40, 100], [160, 100]],
      [[100, 40], [100, 160]],
      [[40, 40], [160, 40]],
      [[40, 90], [160, 90]],
      [[100, 40], [100, 160]],
      [[40, 40], [40, 140]],
      [[40, 40], [140, 40]],
      [[140, 40], [140, 140]],
      [[40, 140], [140, 140]],
      [[90, 40], [90, 140]],
    ];
    // 偶数笔：抬笔事件正常；奇数笔：抬笔晚到，排在下一笔落笔之后。
    let t = 0;
    let pendingUp: PointerEvent | undefined;
    writing.forEach(([from, to], index) => {
      send(canvas, stamped(down(from[0], from[1]), (t += 10)));
      if (pendingUp) send(canvas, pendingUp);
      send(canvas, stamped(move(to[0], to[1]), (t += 10)));
      const end = stamped(up(to[0], to[1]), (t += 10));
      if (index % 2 === 0) {
        send(canvas, end);
        pendingUp = undefined;
      } else {
        pendingUp = stamped(up(to[0], to[1]), t - 25);
      }
    });
    if (pendingUp) send(canvas, pendingUp);
    const saved = last() ?? [];
    expect(saved.length).toBeGreaterThanOrEqual(writing.length - 1);
    for (const stroke of saved) expect(stroke.points).toHaveLength(2);
  });
});

describe("BoardPanel 对触控笔触摸的处理", () => {
  /** Safari 没有 TouchEvent 构造函数的兼容层，用普通事件带上 touchType 就够。 */
  function touch(type: string, touchType: string) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "changedTouches", { value: [{ touchType }] });
    return event;
  }

  it.each(["touchstart", "touchmove"])(
    "触控笔的 %s 被拦下，不让 Scribble 吞掉紧接着的落笔；手指的不拦",
    (type) => {
      render({ strokes: [] });
      const canvas = canvasOf();
      const stylus = touch(type, "stylus");
      canvas.dispatchEvent(stylus);
      expect(stylus.defaultPrevented).toBe(true);
      const finger = touch(type, "direct");
      canvas.dispatchEvent(finger);
      expect(finger.defaultPrevented).toBe(false);
    },
  );
});

describe("BoardPanel 的开关", () => {
  it("两个开关反映偏好并回调；后端不支持旁观时不显示旁观开关", () => {
    const onAttachBoard = vi.fn();
    const onWatchBoard = vi.fn();
    render({ onAttachBoard, onWatchBoard, watchBoard: false });
    const switches = host.querySelectorAll<HTMLButtonElement>("button[role=switch]");
    expect(host.textContent).toContain("随消息自动附带");
    expect(host.textContent).toContain("画板旁观");
    act(() => switches[0].click());
    act(() => switches[1].click());
    expect(onAttachBoard.mock.calls[0][0]).toBe(true);
    expect(onWatchBoard.mock.calls[0][0]).toBe(true);

    render({ canWatch: false });
    expect(host.textContent).not.toContain("画板旁观");
  });

  it("两个开关和「现在看看」排成一行：开关在左，按钮紧跟右边，画板窄了才换行", () => {
    render();
    const row = host.querySelector(".board-options-list") as HTMLElement;
    expect(row).toBeTruthy();
    // 竖着堆会白占掉一大块画板高度。
    expect(row.className).not.toContain("vertical");
    expect(row.className).toContain("wrap");
    const labels = [...row.querySelectorAll("label")];
    expect(labels.map((label) => label.textContent)).toEqual(["随消息自动附带", "画板旁观"]);
    for (const label of labels) expect(label.parentElement).toBe(row);
    const look = [...row.querySelectorAll("button")].find((item) =>
      item.textContent?.includes("现在看看"),
    );
    // 「现在看看」就在这一行里、两个开关后面，不再另起一行。
    expect(look?.parentElement).toBe(row);
    expect(row.textContent?.replace(/\s/g, "")).toContain("随消息自动附带画板旁观现在看看");
  });
});

describe("BoardPanel 的旁观提示条", () => {
  it("安静后提示；「问问 AI」把画板和提示交出去并收起", async () => {
    const onAskNote = vi.fn();
    render({ onAskNote });
    await wait(QUIET_MS);
    expect(glanceMock).toHaveBeenCalledWith(
      "data:image/png;base64,QQ==",
      "求极限",
      "学生：求极限\nAI：答案是 1",
    );
    expect(host.textContent).toContain("AI 觉得：第二步符号错了");

    await act(async () => button("问问AI")?.click());
    expect(onAskNote).toHaveBeenCalledWith(expect.any(File), "第二步符号错了");
    expect(host.textContent).not.toContain("AI 觉得");
  });

  it("自动看了一眼、没发现问题时也给一句轻提示", async () => {
    glanceMock.mockResolvedValueOnce(null);
    render();
    await wait(QUIET_MS);
    expect(host.textContent).toContain("没发现明显问题");
  });

  it("「忽略」收起；不理它 60 秒后自动淡出", async () => {
    render();
    await wait(QUIET_MS);
    act(() => button("忽略")?.click());
    expect(host.textContent).not.toContain("AI 觉得");

    render({ strokes: [...strokes, ...strokes], watchBoard: true });
    await wait(QUIET_MS + 90_000);
    expect(host.textContent).toContain("AI 觉得");
    await wait(60_000);
    expect(host.textContent).not.toContain("AI 觉得");
  });

  it("没开旁观时不发请求", async () => {
    render({ watchBoard: false });
    await wait(300_000);
    expect(glanceMock).not.toHaveBeenCalled();
  });
});

describe("画板旁观的「现在看看」", () => {
  it("点一下立即看，没发现问题时给一句提示，同一份笔迹不再自动看", async () => {
    glanceMock.mockResolvedValueOnce(null);
    render();
    expect(button("现在看看")).toBeTruthy();
    await act(async () => {
      button("现在看看")?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(glanceMock).toHaveBeenCalledOnce();
    expect(host.textContent).toContain("没发现明显问题");
    await wait(QUIET_MS);
    expect(glanceMock).toHaveBeenCalledOnce();
  });

  it("请求失败时提示稍后再试", async () => {
    glanceMock.mockRejectedValueOnce(new Error("429"));
    render();
    await act(async () => {
      button("现在看看")?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(host.textContent).toContain("现在看不了");
  });

  it("正在回答、画板为空、后端不支持时不可点或不显示", () => {
    render({ busy: true });
    expect((button("现在看看") as HTMLButtonElement | undefined)?.disabled).toBe(true);
    render({ strokes: [] });
    expect((button("现在看看") as HTMLButtonElement | undefined)?.disabled).toBe(true);
    render({ canWatch: false });
    expect(host.textContent).not.toContain("现在看看");
  });
});

describe("BoardPanel 的全屏模式", () => {
  it("侧边给「全屏」，全屏给「回到侧边」；窗口不够宽时不给切换", () => {
    const onToggleMode = vi.fn();
    render({ onToggleMode });
    act(() => ariaButton("全屏")?.click());
    expect(onToggleMode).toHaveBeenCalledTimes(1);

    render({ mode: "full", onToggleMode });
    expect(host.querySelector(".board-panel")?.classList.contains("board-full")).toBe(true);
    expect(host.querySelector(".board-panel")?.getAttribute("aria-modal")).toBe("true");
    act(() => ariaButton("回到侧边")?.click());
    expect(onToggleMode).toHaveBeenCalledTimes(2);

    render({ mode: "full", canToggleMode: false });
    expect(ariaButton("回到侧边")).toBeNull();
  });

  it("全屏里「问 AI」：空画板禁用；有笔迹时把整块画板连同这句话交给主会话", async () => {
    const onAskAI = vi.fn();
    render({ mode: "full", strokes: [], onAskAI });
    act(() => ariaButton("问 AI")?.click());
    expect(host.textContent).toContain("画板里还没有内容");
    expect(ariaButton("发送给 AI")?.disabled).toBe(true);

    // 这次重渲染沿用上一个场景已经打开的提问条。
    render({ mode: "full", strokes, onAskAI });
    await act(async () => {
      ariaButton("发送给 AI")?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onAskAI).toHaveBeenCalledWith(expect.any(File), "看看我写得对不对");
  });

  it("全屏里的「题目」参照默认收起，点开才显示题干", () => {
    render({ mode: "full", getReference: () => ({ text: "求 $x$ 的极限" }) });
    expect(host.querySelector(".board-reference")).toBeNull();
    act(() => ariaButton("题目")?.click());
    expect(host.querySelector(".board-reference")?.textContent).toContain("求");
  });

  it("全屏里「选项」展开同一行开关，再点一次收起", () => {
    render({ mode: "full" });
    expect(host.querySelector(".board-options-list")).toBeNull();
    tap(ariaButton("选项") as HTMLButtonElement);
    const row = host.querySelector(".board-options-list") as HTMLElement;
    expect(row).toBeTruthy();
    expect(row.querySelectorAll("label")).toHaveLength(2);
    expect(ariaButton("选项")?.getAttribute("aria-expanded")).toBe("true");
    tap(ariaButton("选项") as HTMLButtonElement);
    expect(host.querySelector(".board-options-list")).toBeNull();
  });
});

describe("画板顶部的按钮：按下就生效", () => {
  it("触控笔点一下：不等 click 就执行，随后的 click 不会再来一次", () => {
    const onToggleMode = vi.fn();
    render({ onToggleMode });
    const toggle = ariaButton("全屏") as HTMLButtonElement;
    tap(toggle);
    expect(onToggleMode).toHaveBeenCalledTimes(1);
    // iPad 上第一下常常没有 click；真补了一个也不能重复执行。
    fire(toggle, pointerClick());
    expect(onToggleMode).toHaveBeenCalledTimes(1);
  });

  it("只有 click 的路径（键盘 Enter / 空格、辅助技术）照常可用", () => {
    const onClose = vi.fn();
    render({ onClose });
    act(() => (ariaButton("收起画板") as HTMLButtonElement).click());
    expect(onClose).toHaveBeenCalledTimes(1);
    fire(ariaButton("收起画板") as HTMLButtonElement, new MouseEvent("click", { bubbles: true, detail: 0 }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("手指在按钮外面松开不算点它", () => {
    const onClose = vi.fn();
    render({ onClose });
    const close = ariaButton("收起画板") as HTMLButtonElement;
    close.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 40,
        height: 40,
        right: 40,
        bottom: 40,
        x: 0,
        y: 0,
        toJSON() {},
      }) as DOMRect;
    fire(close, pointer("pointerdown", { clientX: 20, clientY: 20 }));
    fire(close, pointer("pointerup", { clientX: 200, clientY: 200 }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("清空画板这些历史按钮同样按下就生效", () => {
    const onStrokes = vi.fn();
    render({ strokes, onStrokes });
    const clear = ariaButton("清空画板") as HTMLButtonElement;
    expect(clear.disabled).toBe(false);
    tap(clear);
    expect(onStrokes).toHaveBeenCalledTimes(1);
    expect(onStrokes.mock.calls[0][0]).toEqual([]);
  });

  it("工具按钮按下就切换", () => {
    render();
    const pen = () => button("写字") as HTMLButtonElement;
    expect(pen().getAttribute("aria-pressed")).toBe("true");
    tap(button("橡皮") as HTMLButtonElement);
    // antd 换样式时会换掉按钮节点，读状态要重新取。
    expect((button("橡皮") as HTMLButtonElement).getAttribute("aria-pressed")).toBe("true");
    expect(pen().getAttribute("aria-pressed")).toBe("false");
  });
});

describe("BoardPanel 的重渲染", () => {
  it("memo 住：外面重渲染时画板不重新算指纹", () => {
    const stable = {
      strokes,
      sessions: [],
      onOpenChild: () => {},
      onStrokes: () => {},
      onAskBoard: () => {},
      attachBoard: false,
      onAttachBoard: () => {},
      canWatch: true,
      watchBoard: false,
      onWatchBoard: () => {},
      glanceQuietMs: QUIET_MS,
      glanceMinGapMs: 60_000,
      busy: false,
      getQuestion: () => "求极限",
      getGlanceContext: () => "学生：求极限\nAI：答案是 1",
      onAskNote: () => {},
      mode: "side" as const,
      canToggleMode: true,
      onToggleMode: () => {},
      getReference: () => undefined,
      onAskAI: () => {},
      onClose: () => {},
    };
    function Harness() {
      const [tick, setTick] = useState(0);
      return (
        <div data-tick={tick}>
          <button onClick={() => setTick((value) => value + 1)}>重渲染</button>
          <BoardPanel {...stable} />
        </div>
      );
    }
    act(() => root.render(<Harness />));
    const before = signatureMock.mock.calls.length;
    act(() => button("重渲染")?.click());
    expect(signatureMock.mock.calls.length).toBe(before);
  });
});
