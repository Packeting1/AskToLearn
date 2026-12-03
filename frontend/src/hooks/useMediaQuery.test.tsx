// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useMediaQuery } from "./useMediaQuery";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

/** 只实现 hook 用到的那几个成员：matches 和 change 订阅。 */
function fakeQuery(initial: boolean) {
  const listeners = new Set<() => void>();
  const list = {
    matches: initial,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  };
  return {
    list: list as unknown as MediaQueryList,
    set(matches: boolean) {
      list.matches = matches;
      for (const listener of listeners) listener();
    },
  };
}

let host: HTMLDivElement | undefined;
let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  vi.unstubAllGlobals();
});

function mountProbe(query: string, onValue: (value: boolean) => void) {
  const container = document.createElement("div");
  document.body.append(container);
  host = container;
  const created = createRoot(container);
  root = created;
  function Probe() {
    onValue(useMediaQuery(query));
    return null;
  }
  act(() => created.render(<Probe />));
}

describe("useMediaQuery", () => {
  it("跟着 matchMedia 的 change 更新", () => {
    const fake = fakeQuery(false);
    vi.stubGlobal("matchMedia", () => fake.list);
    const values: boolean[] = [];
    // 每条用例用不同 query：模块里按 query 缓存 MediaQueryList，避免读到上一条的假对象。
    mountProbe("(min-width: 901px)", (value) => values.push(value));

    expect(values[values.length - 1]).toBe(false);
    act(() => fake.set(true));
    expect(values[values.length - 1]).toBe(true);
    act(() => fake.set(false));
    expect(values[values.length - 1]).toBe(false);
  });

  it("没有 matchMedia 的环境按不命中处理", () => {
    vi.stubGlobal("matchMedia", undefined);
    const values: boolean[] = [];
    mountProbe("(min-width: 902px)", (value) => values.push(value));
    expect(values[values.length - 1]).toBe(false);
  });
});
