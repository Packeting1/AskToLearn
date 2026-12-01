// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MIN_GAP_MS, QUIET_MS, useBoardWatcher } from "./useBoardWatcher";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

type Props = Parameters<typeof useBoardWatcher>[0];

let root: Root;
let glance: ReturnType<typeof vi.fn<() => Promise<string | null>>>;
let onNote: ReturnType<typeof vi.fn<(note: string) => void>>;

function Probe(props: Props) {
  useBoardWatcher(props);
  return null;
}

function render(props: Partial<Props> = {}) {
  act(() =>
    root.render(
      <Probe enabled signature="1" paused={false} glance={glance} onNote={onNote} {...props} />,
    ),
  );
}

const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

function setHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { value: hidden, configurable: true });
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
}

beforeEach(() => {
  vi.useFakeTimers();
  glance = vi.fn(async () => "第二步符号错了");
  onNote = vi.fn();
  root = createRoot(document.createElement("div"));
});

afterEach(() => {
  act(() => root.unmount());
  setHidden(false);
  vi.useRealTimers();
});

describe("useBoardWatcher", () => {
  it("安静满 15 秒才看，看出问题就提示", async () => {
    render();
    await advance(QUIET_MS - 1);
    expect(glance).not.toHaveBeenCalled();
    await advance(1);
    expect(glance).toHaveBeenCalledOnce();
    expect(onNote).toHaveBeenCalledWith("第二步符号错了");
  });

  it("又落了新笔就重新计时", async () => {
    render({ signature: "1" });
    await advance(QUIET_MS - 1000);
    render({ signature: "2" });
    await advance(QUIET_MS - 1);
    expect(glance).not.toHaveBeenCalled();
    await advance(1);
    expect(glance).toHaveBeenCalledOnce();
  });

  it("同一份笔迹只看一次；两次调用至少隔 90 秒", async () => {
    render({ signature: "1" });
    await advance(QUIET_MS);
    render({ signature: "1", paused: true });
    render({ signature: "1" });
    await advance(20_000);
    expect(glance).toHaveBeenCalledOnce();

    render({ signature: "2" });
    await advance(QUIET_MS);
    expect(glance).toHaveBeenCalledOnce();
    await advance(MIN_GAP_MS - 20_000 - QUIET_MS);
    expect(glance).toHaveBeenCalledTimes(2);
  });

  it("没开、正在回答、画板是空的、窗口不可见时一次都不发", async () => {
    render({ enabled: false });
    await advance(MIN_GAP_MS * 2);
    render({ paused: true });
    await advance(MIN_GAP_MS * 2);
    render({ signature: "" });
    await advance(MIN_GAP_MS * 2);
    setHidden(true);
    render();
    await advance(MIN_GAP_MS * 2);
    expect(glance).not.toHaveBeenCalled();

    setHidden(false);
    await advance(QUIET_MS);
    expect(glance).toHaveBeenCalledOnce();
  });

  it("没发现问题（null）不提示；请求失败也不提示，也不抛出", async () => {
    glance.mockResolvedValueOnce(null);
    render({ signature: "1" });
    await advance(QUIET_MS);
    glance.mockRejectedValueOnce(new Error("429"));
    render({ signature: "2" });
    await advance(MIN_GAP_MS);
    expect(glance).toHaveBeenCalledTimes(2);
    expect(onNote).not.toHaveBeenCalled();
  });
});
