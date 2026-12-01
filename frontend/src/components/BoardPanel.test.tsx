// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FIXED_PRESSURE, type Stroke } from "../lib/board";
import { QUIET_MS } from "../hooks/useBoardWatcher";
import { BoardPanel } from "./BoardPanel";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const glanceMock = vi.hoisted(() => vi.fn());
const imageMock = vi.hoisted(() => vi.fn());
vi.mock("../lib/api", () => ({ boardGlance: glanceMock }));
vi.mock("../lib/images", () => ({ toBase64: async () => "QQ==" }));
vi.mock("../lib/board", async (original) => ({
  ...(await original<typeof import("../lib/board")>()),
  boardImage: imageMock,
}));

const strokes: Stroke[] = [{ width: 2.6, points: [{ x: 0.1, y: 0.1, p: FIXED_PRESSURE }] }];

let host: HTMLElement;
let root: Root;

class FakeResizeObserver {
  observe() {}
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

function render(props: Partial<Parameters<typeof BoardPanel>[0]> = {}) {
  const all = {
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
    busy: false,
    getQuestion: () => "求极限",
    onAskNote: () => {},
    onClose: () => {},
    ...props,
  };
  act(() => root.render(<BoardPanel {...all} />));
}

const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((item) => item.textContent?.replace(/\s/g, "") === label);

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
