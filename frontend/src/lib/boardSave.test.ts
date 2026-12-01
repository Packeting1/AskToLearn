import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Stroke } from "./board";
import { BOARD_SAVE_DELAY_MS, createBoardSaver } from "./boardSave";

const stroke = (x: number): Stroke => ({
  width: 2.6,
  points: [{ x, y: 0, p: 0.5 }],
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("画板保存防抖", () => {
  it("连续抬笔只写一次，写的是最后一次的笔迹", () => {
    const save = vi.fn();
    const saver = createBoardSaver(save);
    saver.schedule("a", [stroke(0.1)]);
    saver.schedule("a", [stroke(0.1), stroke(0.2)]);
    vi.advanceTimersByTime(BOARD_SAVE_DELAY_MS - 1);
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith("a", [stroke(0.1), stroke(0.2)]);
  });

  it("flush 立刻写还没落盘的那一笔，没有就不写", () => {
    const save = vi.fn();
    const saver = createBoardSaver(save);
    saver.flush();
    expect(save).not.toHaveBeenCalled();

    saver.schedule("a", [stroke(0.3)]);
    saver.flush();
    expect(save).toHaveBeenCalledTimes(1);
    saver.flush();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("切会话前先 flush：旧笔迹记在旧会话，新笔迹记在新会话", () => {
    const save = vi.fn();
    const saver = createBoardSaver(save);
    saver.schedule("old", [stroke(0.1)]);
    saver.flush();
    saver.schedule("new", [stroke(0.9)]);
    saver.flush();
    expect(save.mock.calls).toEqual([
      ["old", [stroke(0.1)]],
      ["new", [stroke(0.9)]],
    ]);
  });
});
