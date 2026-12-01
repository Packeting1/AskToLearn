// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FIXED_PRESSURE, type Stroke } from "../lib/board";
import { useBoardHistory } from "./useBoardHistory";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function stroke(x: number): Stroke {
  return { width: 2.6, points: [{ x, y: 0.1, p: FIXED_PRESSURE }] };
}

type Api = ReturnType<typeof useBoardHistory>;

function mount(initial: Stroke[]) {
  const saved = vi.fn<(strokes: Stroke[]) => void>();
  const container = document.createElement("div");
  const root = createRoot(container);
  let api!: Api;
  let props = initial;
  function Probe() {
    api = useBoardHistory(props, saved);
    return null;
  }
  const render = () => act(() => root.render(<Probe />));
  // 外层像 App 那样：交出去的笔迹原样当成下一份 props 传回来。
  saved.mockImplementation((next) => {
    props = next;
  });
  return { api: () => api, saved, root, render, setProps: (next: Stroke[]) => (props = next) };
}

let mounted: Root | undefined;
afterEach(() => {
  act(() => mounted?.unmount());
  mounted = undefined;
});

describe("useBoardHistory", () => {
  it("提交、撤销、重做都会把笔迹交给外面，清空也一样", async () => {
    const h = mount([]);
    mounted = h.root;
    await h.render();
    await act(() => h.api().commit([stroke(0.1)]));
    await act(() => h.api().commit([stroke(0.1), stroke(0.2)]));
    await h.render();
    expect(h.api().canUndo).toBe(true);

    await act(() => h.api().commit([]));
    await h.render();
    expect(h.saved).toHaveBeenLastCalledWith([]);
    await act(() => h.api().undo());
    await h.render();
    expect(h.api().strokes).toHaveLength(2);
    await act(() => h.api().redo());
    await h.render();
    expect(h.api().strokes).toEqual([]);
    expect(h.api().canRedo).toBe(false);
  });

  it("外面换了一份笔迹（切会话）就重新开始，撤销不会回到上一个会话的笔迹", async () => {
    const h = mount([stroke(0.1)]);
    mounted = h.root;
    await h.render();
    await act(() => h.api().commit([]));
    await h.render();
    expect(h.api().canUndo).toBe(true);

    h.setProps([stroke(0.9)]);
    await h.render();
    expect(h.api().canUndo).toBe(false);
    expect(h.api().strokes).toEqual([stroke(0.9)]);
  });

  it("Ctrl+Z / Ctrl+Shift+Z 生效，在输入框里按则不抢", async () => {
    const h = mount([]);
    mounted = h.root;
    await h.render();
    await act(() => h.api().commit([stroke(0.1)]));
    await h.render();

    const input = document.createElement("textarea");
    document.body.append(input);
    await act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
    });
    expect(h.api().strokes).toHaveLength(1);
    input.remove();

    await act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true }));
    });
    await h.render();
    expect(h.api().strokes).toEqual([]);
    await act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Z", ctrlKey: true, shiftKey: true }));
    });
    await h.render();
    expect(h.api().strokes).toHaveLength(1);
  });
});
