// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ExamDetail } from "../../lib/bankExam";
import { ExamPrint } from "./ExamPrint";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const detail = {
  exam: { title: "模拟卷", total_score: 100, duration_min: 180, questions: 0 },
  sections: [],
  answers: [],
} as unknown as ExamDetail;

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
  vi.unstubAllGlobals();
});

describe("打印视图", () => {
  it("父组件反复重渲染（每次都是新的回调）也只在 800ms 后打印一次", async () => {
    const print = vi.fn(() => window.dispatchEvent(new Event("beforeprint")));
    vi.stubGlobal("print", print);
    const started = vi.fn();
    const renderWith = () =>
      root.render(
        <ExamPrint
          detail={detail}
          withAnswers={false}
          onStarted={() => started()}
          onUnsupported={() => {}}
          onDone={() => {}}
        />,
      );
    await act(async () => renderWith());
    for (let step = 0; step < 4; step += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(150);
        renderWith();
      });
    }
    expect(print).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(print).toHaveBeenCalledTimes(1);
    expect(started).toHaveBeenCalledTimes(1);
  });

  it("打印没有真的弹出来时通知上层", async () => {
    vi.stubGlobal("print", vi.fn());
    const unsupported = vi.fn();
    await act(async () => {
      root.render(
        <ExamPrint
          detail={detail}
          withAnswers={false}
          onStarted={() => {}}
          onUnsupported={unsupported}
          onDone={() => {}}
        />,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800 + 1600);
    });
    expect(unsupported).toHaveBeenCalledTimes(1);
  });

  it("afterprint 时通知上层拆掉打印视图", async () => {
    vi.stubGlobal("print", vi.fn(() => window.dispatchEvent(new Event("beforeprint"))));
    const done = vi.fn();
    await act(async () => {
      root.render(
        <ExamPrint
          detail={detail}
          withAnswers={false}
          onStarted={() => {}}
          onUnsupported={() => {}}
          onDone={done}
        />,
      );
    });
    window.dispatchEvent(new Event("afterprint"));
    expect(done).toHaveBeenCalledTimes(1);
  });
});
