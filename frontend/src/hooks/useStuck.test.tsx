// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useStuck } from "./useStuck";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

function Probe({ active, delay }: { active: boolean; delay?: number }) {
  const stuck = useStuck(active, delay);
  return <span data-stuck={stuck}>{stuck ? "stuck" : "calm"}</span>;
}

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const state = () => host.querySelector("span")?.getAttribute("data-stuck");

describe("useStuck", () => {
  it("active 持续到阈值才变成 true", () => {
    act(() => root.render(<Probe active />));
    expect(state()).toBe("false");

    act(() => vi.advanceTimersByTime(89_999));
    expect(state()).toBe("false");

    act(() => vi.advanceTimersByTime(1));
    expect(state()).toBe("true");
  });

  it("active 变 false 时取消计时并回到 false", () => {
    act(() => root.render(<Probe active />));
    act(() => vi.advanceTimersByTime(60_000));
    expect(state()).toBe("false");

    act(() => root.render(<Probe active={false} />));
    act(() => vi.advanceTimersByTime(120_000));
    expect(state()).toBe("false");
  });

  it("重新 active 会从零开始计时", () => {
    act(() => root.render(<Probe active />));
    act(() => vi.advanceTimersByTime(80_000));
    act(() => root.render(<Probe active={false} />));
    act(() => root.render(<Probe active />));
    expect(state()).toBe("false");

    act(() => vi.advanceTimersByTime(89_999));
    expect(state()).toBe("false");

    act(() => vi.advanceTimersByTime(1));
    expect(state()).toBe("true");
  });

  it("同样的 active 重渲染不会重置计时", () => {
    act(() => root.render(<Probe active />));
    act(() => vi.advanceTimersByTime(60_000));
    act(() => root.render(<Probe active />));
    act(() => vi.advanceTimersByTime(30_000));
    expect(state()).toBe("true");
  });

  it("组件卸载时清掉计时器", () => {
    act(() => root.render(<Probe active />));
    expect(vi.getTimerCount()).toBe(1);
    act(() => root.unmount());
    expect(vi.getTimerCount()).toBe(0);
  });
});
