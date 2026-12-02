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
});

describe("BoardPanel 的旁观提示条", () => {
  it("安静后提示；「问问 AI」把画板和提示交出去并收起", async () => {
    const onAskNote = vi.fn();
    render({ onAskNote });
    await wait(QUIET_MS);
    expect(glanceMock).toHaveBeenCalledWith("data:image/png;base64,QQ==", "求极限");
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
