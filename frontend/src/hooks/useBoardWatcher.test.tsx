// @vitest-environment happy-dom
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MIN_GAP_MS, QUIET_MS, useBoardWatcher } from "./useBoardWatcher";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

type Props = Parameters<typeof useBoardWatcher>[0];
type Api = ReturnType<typeof useBoardWatcher>;

let root: Root;
let glance: ReturnType<typeof vi.fn<() => Promise<string | null>>>;
let onNote: ReturnType<typeof vi.fn<(note: string) => void>>;
let onEmpty: ReturnType<typeof vi.fn<() => void>>;
let api: Api;

function Probe({ onApi, ...props }: Props & { onApi: (api: Api) => void }) {
  const value = useBoardWatcher(props);
  useEffect(() => onApi(value), [onApi, value]);
  return null;
}

function render(props: Partial<Props> = {}) {
  act(() =>
    root.render(
      <Probe
        enabled
        signature="1"
        paused={false}
        glance={glance}
        onNote={onNote}
        onEmpty={onEmpty}
        onApi={(value) => {
          api = value;
        }}
        {...props}
      />,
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
  onEmpty = vi.fn();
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

  it("同一份笔迹只看一次；两次调用至少隔 60 秒", async () => {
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

  it("安静时间和最小间隔可以按设置改", async () => {
    render({ quietMs: 5_000, minGapMs: 40_000 });
    await advance(5_000);
    expect(glance).toHaveBeenCalledOnce();
    render({ signature: "2", quietMs: 5_000, minGapMs: 40_000 });
    await advance(5_000);
    expect(glance).toHaveBeenCalledOnce();
    await advance(40_000 - 5_000);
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

  it("自动看没发现问题时给一句轻提示；请求失败静默", async () => {
    glance.mockResolvedValueOnce(null);
    render({ signature: "1" });
    await advance(QUIET_MS);
    expect(onEmpty).toHaveBeenCalledOnce();
    glance.mockRejectedValueOnce(new Error("429"));
    render({ signature: "2" });
    await advance(MIN_GAP_MS);
    expect(glance).toHaveBeenCalledTimes(2);
    expect(onNote).not.toHaveBeenCalled();
    expect(onEmpty).toHaveBeenCalledOnce();
  });

  it("「现在看看」立即看一次，同一份笔迹不再自动看，之后仍受最小间隔限制", async () => {
    glance.mockResolvedValueOnce("符号错了");
    render({ signature: "1" });
    let note: string | null | undefined = null;
    await act(async () => {
      note = await api.glanceNow();
    });
    expect(note).toBe("符号错了");
    expect(glance).toHaveBeenCalledOnce();
    expect(onNote).toHaveBeenCalledWith("符号错了");

    // 同一份笔迹不再自动看一次。
    await advance(QUIET_MS);
    expect(glance).toHaveBeenCalledOnce();

    // 新笔迹：安静时间到了也要等最小间隔。
    render({ signature: "2" });
    await advance(QUIET_MS);
    expect(glance).toHaveBeenCalledOnce();
    await advance(MIN_GAP_MS);
    expect(glance).toHaveBeenCalledTimes(2);
  });

  it("画板空时「现在看看」不发；失败向调用方抛出，再点可以重试", async () => {
    render({ signature: "" });
    await act(async () => {
      expect(await api.glanceNow()).toBeNull();
    });
    expect(glance).not.toHaveBeenCalled();

    render({ signature: "1" });
    glance.mockRejectedValueOnce(new Error("429"));
    await act(async () => {
      await expect(api.glanceNow()).rejects.toThrow("429");
    });
    expect(glance).toHaveBeenCalledOnce();

    glance.mockResolvedValueOnce(null);
    await act(async () => {
      expect(await api.glanceNow()).toBeNull();
    });
    expect(glance).toHaveBeenCalledTimes(2);
  });

  it("并发时第二次点击不算「没发现问题」", async () => {
    let release!: (value: string | null) => void;
    glance.mockImplementationOnce(
      () =>
        new Promise<string | null>((resolve) => {
          release = resolve;
        }),
    );
    render({ signature: "1" });
    let first: string | null | undefined;
    await act(async () => {
      const running = api.glanceNow();
      expect(await api.glanceNow()).toBeUndefined();
      release("符号错了");
      first = await running;
    });

    expect(first).toBe("符号错了");
    expect(onEmpty).not.toHaveBeenCalled();
  });
});
