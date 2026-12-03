// @vitest-environment happy-dom
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ViewState } from "../lib/chat";
import { MIN_GAP_MS } from "../lib/teacherSignals";
import {
  TeacherProvider,
  useTeacher,
  type TeacherApi,
  type TeacherProviderProps,
} from "./useTeacher";

const api = vi.hoisted(() => ({ fetchAssist: vi.fn() }));

vi.mock("../lib/api", () => ({ fetchAssist: api.fetchAssist }));

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const HINT = "先补一项逾期的计划，别把整张表重排。";
const NOW = new Date("2026-03-01T09:00:00Z").getTime();

let host: HTMLDivElement;
let root: Root;
let latest: TeacherApi | undefined;

function Probe() {
  const teacher = useTeacher();
  useEffect(() => {
    latest = teacher;
  });
  return null;
}

function draw(overrides: Partial<TeacherProviderProps> = {}) {
  const onAsk = overrides.onAsk ?? vi.fn();
  const onDismiss = overrides.onDismiss ?? vi.fn();
  act(() => {
    root.render(
      <TeacherProvider
        enabled
        examMode={false}
        onAsk={onAsk}
        dismissed={{}}
        onDismiss={onDismiss}
        {...overrides}
      >
        <Probe />
      </TeacherProvider>,
    );
  });
  return { onAsk, onDismiss };
}

/** 让自动请求的 Promise 和随之而来的状态更新跑完。 */
async function advance(ms = 1) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function settle() {
  await act(async () => {
    for (let index = 0; index < 3; index++) await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  api.fetchAssist.mockReset();
  api.fetchAssist.mockResolvedValue(HINT);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  latest = undefined;
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("TeacherProvider", () => {
  it("有逾期时自动请求一次，带上当前 view / learning", async () => {
    const view: ViewState = { screen: "learning", tab: "plan" };
    const learning = { overdue: 2 };
    draw({ view, learning });

    await advance();
    expect(api.fetchAssist).toHaveBeenCalledTimes(1);
    expect(api.fetchAssist).toHaveBeenLastCalledWith(
      expect.objectContaining({ trigger: "overdue_plan", view, learning }),
    );
    expect(latest?.notice).toMatchObject({
      key: "overdue_plan:default",
      hint: HINT,
      trigger: "overdue_plan",
    });

    draw({ view, learning });
    await advance();
    expect(api.fetchAssist).toHaveBeenCalledTimes(1);
  });

  it("考试模式下自动信号不触发", async () => {
    draw({ examMode: true, learning: { overdue: 1 } });
    await advance();
    expect(api.fetchAssist).not.toHaveBeenCalled();
    expect(latest?.notice).toBeNull();
  });

  it("第二次主动提示要等满 10 分钟", async () => {
    draw();

    await act(async () => {
      latest?.consider({ overdue: 1 });
      await Promise.resolve();
    });
    expect(api.fetchAssist).toHaveBeenCalledTimes(1);
    expect(latest?.notice?.trigger).toBe("overdue_plan");

    await act(async () => {
      latest?.consider({ returningDays: 2 });
      await Promise.resolve();
    });
    expect(api.fetchAssist).toHaveBeenCalledTimes(1);

    vi.setSystemTime(NOW + MIN_GAP_MS);
    await act(async () => {
      latest?.consider({ returningDays: 2 });
      await Promise.resolve();
    });
    expect(api.fetchAssist).toHaveBeenCalledTimes(2);
    expect(api.fetchAssist.mock.calls[1][0]).toMatchObject({ trigger: "returning" });
  });

  it("24 小时内关掉的 key 不再请求", async () => {
    draw({
      dismissed: { "overdue_plan:default": NOW },
      learning: { overdue: 1 },
    });
    await advance();
    expect(api.fetchAssist).not.toHaveBeenCalled();
    expect(latest?.notice).toBeNull();
  });

  it("请求失败或返回空提示都静默", async () => {
    draw();
    api.fetchAssist.mockRejectedValueOnce(new Error("offline"));

    await act(async () => {
      latest?.consider({ overdue: 1 });
      await Promise.resolve();
    });
    expect(latest?.notice).toBeNull();

    api.fetchAssist.mockResolvedValueOnce(null);
    await act(async () => {
      vi.setSystemTime(NOW + MIN_GAP_MS);
      latest?.consider({ returningDays: 2 });
      await Promise.resolve();
    });
    await settle();
    expect(latest?.notice).toBeNull();
  });

  it("consider 只传 elapsed_ms 也能判成卡题，并原样带给后端", async () => {
    draw();
    await act(async () => {
      latest?.consider({ target: "q1", elapsed_ms: 120_000, question: "第 1 题" });
      await Promise.resolve();
    });

    expect(api.fetchAssist).toHaveBeenCalledWith(
      expect.objectContaining({ trigger: "stuck_question", elapsed_ms: 120_000 }),
    );
    expect(latest?.notice?.key).toBe("stuck_question:q1");
  });

  it("同一考点连错两次才提示，答对一次就清掉连错", async () => {
    draw();

    await act(async () => {
      latest?.recordAnswer({ concept: "极限", correct: false, question: "第 1 题" });
      await Promise.resolve();
    });
    expect(api.fetchAssist).not.toHaveBeenCalled();

    await act(async () => {
      latest?.recordAnswer({ concept: "极限", correct: true, question: "第 2 题" });
      latest?.recordAnswer({ concept: "极限", correct: false, question: "第 3 题" });
      await Promise.resolve();
    });
    expect(api.fetchAssist).not.toHaveBeenCalled();

    await act(async () => {
      latest?.recordAnswer({ concept: "极限", correct: false, question: "第 4 题" });
      await Promise.resolve();
    });
    expect(api.fetchAssist).toHaveBeenLastCalledWith(
      expect.objectContaining({
        trigger: "repeated_wrong",
        concept: "极限",
        question: "第 4 题",
      }),
    );
    expect(latest?.notice?.trigger).toBe("repeated_wrong");
  });

  it("request 把题干、选项、考点和用时带给 fetchAssist", async () => {
    draw();
    await act(async () => {
      void latest?.request("stuck_question", {
        target: "q7",
        question: "求这个极限。",
        options: ["A", "B"],
        concept: "极限",
        elapsed_ms: 120_000,
      });
      await Promise.resolve();
    });

    const input = api.fetchAssist.mock.calls[0][0] as Record<string, unknown>;
    expect(input).toMatchObject({
      trigger: "stuck_question",
      question: "求这个极限。",
      options: ["A", "B"],
      concept: "极限",
      elapsed_ms: 120_000,
    });
    expect(input).not.toHaveProperty("target");
    expect(latest?.notice?.trigger).toBe("stuck_question");
  });
});
