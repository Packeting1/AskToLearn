// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useElapsedSeconds } from "./useElapsedSeconds";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

let host: HTMLElement;
let root: Root;

function Probe({ running }: { running: boolean }) {
  return <span>{useElapsedSeconds(running)}</span>;
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("useElapsedSeconds", () => {
  it("运行中每秒刷新，停下保留用时，下次重新从头计", () => {
    vi.useFakeTimers();
    act(() => root.render(<Probe running />));
    expect(host.textContent).toBe("0");

    act(() => vi.advanceTimersByTime(7000));
    expect(host.textContent).toBe("7");

    act(() => root.render(<Probe running={false} />));
    expect(host.textContent).toBe("7");

    act(() => root.render(<Probe running />));
    act(() => vi.advanceTimersByTime(2000));
    expect(host.textContent).toBe("2");
  });

  it("没运行过就是 0，也不开定时器", () => {
    vi.useFakeTimers();
    act(() => root.render(<Probe running={false} />));
    act(() => vi.advanceTimersByTime(5000));
    expect(host.textContent).toBe("0");
  });
});
