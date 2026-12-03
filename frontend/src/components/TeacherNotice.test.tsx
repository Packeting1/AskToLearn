// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TeacherProvider } from "../hooks/useTeacher";
import { TeacherNotice } from "./TeacherNotice";

const api = vi.hoisted(() => ({ fetchAssist: vi.fn() }));

vi.mock("../lib/api", () => ({ fetchAssist: api.fetchAssist }));

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const HINT = "先补一项逾期的计划，别把整张表重排。";
const NOW = new Date("2026-03-01T09:00:00Z").getTime();

let host: HTMLDivElement;
let root: Root;

async function draw() {
  const onAsk = vi.fn();
  const onDismiss = vi.fn();
  act(() => {
    root.render(
      <TeacherProvider
        enabled
        examMode={false}
        view={{ screen: "learning", tab: "plan" }}
        learning={{ overdue: 1 }}
        returningDays={null}
        onAsk={onAsk}
        dismissed={{}}
        onDismiss={onDismiss}
      >
        <TeacherNotice />
      </TeacherProvider>,
    );
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  return { onAsk, onDismiss };
}

const notice = () => host.querySelector<HTMLElement>(".teacher-notice");

function button(label: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll("button")].find(
    (element) => element.textContent?.trim() === label,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  api.fetchAssist.mockReset();
  api.fetchAssist.mockResolvedValue(HINT);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("TeacherNotice", () => {
  it("以 status 显示提示和两个操作；点「知道了」写回关闭记录并隐藏", async () => {
    const { onDismiss } = await draw();

    const panel = notice();
    expect(panel).not.toBeNull();
    expect(panel?.getAttribute("role")).toBe("status");
    expect(panel?.textContent).toContain(HINT);
    expect(button("问问 AI")).not.toBeUndefined();
    expect(button("知道了")).not.toBeUndefined();

    act(() => button("知道了")?.click());
    expect(onDismiss).toHaveBeenCalledWith("overdue_plan:default");
    expect(notice()).toBeNull();
  });

  it("点「问问 AI」把提示交给输入框并收起，不算主动关闭", async () => {
    const { onAsk, onDismiss } = await draw();

    act(() => button("问问 AI")?.click());
    expect(onAsk).toHaveBeenCalledWith(HINT);
    expect(onDismiss).not.toHaveBeenCalled();
    expect(notice()).toBeNull();
  });
});
