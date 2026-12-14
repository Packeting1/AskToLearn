// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { type Drill, type DrillSeed, recentDrills, sendDrill } from "../lib/drills";
import { scheduleReview } from "../lib/plan";
import { DrillPractice } from "./DrillPractice";

vi.mock("../lib/drills", async (original) => ({
  ...await original<typeof import("../lib/drills")>(), recentDrills: vi.fn(), sendDrill: vi.fn(),
}));
vi.mock("./Markdown", () => ({ Markdown: ({ children }: { children: string }) => <span>{children}</span> }));
vi.mock("../lib/plan", async (original) => ({
  ...await original<typeof import("../lib/plan")>(), scheduleReview: vi.fn(),
}));
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const round = { question: "增长率？", options: ["20%", "25%"], hints: ["考虑基数", "使用原值"], attempt: null };
const drill: Drill = {
  id: "d1", version: 0, started: "2026-12-12", demo: false, source: "讲义", topic: "百分比",
  rounds: [round], next_step: "",
};
const changed = vi.fn();

function Harness() {
  const [seed, setSeed] = useState<DrillSeed>({ excerpt: "讲义原文", source: "讲义" });
  return <DrillPractice seed={seed} onChanged={changed} onChat={vi.fn()} onBack={vi.fn()}
    onExcerptUsed={(topic) => setSeed({ topic })} />;
}

async function click(text: string) {
  const button = [...document.querySelectorAll("button")].find((b) => b.textContent.includes(text));
  if (!button || button.disabled) throw new Error(`按钮不可用 ${text}`);
  await act(async () => button.click());
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

it("暂停保留选择和思路，计时排除后台，反馈失败可重试，摘录不会随下次练习重发", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const answered = { ...round, attempt: { choice: 1, level: 1, changes: 1, elapsed_ms: 2000, confidence: "guess" as const }, correct: true };
  const feedback = { ...answered, feedback: { pattern: "思路正确", feedback: "保留分母" }, answer: 1 };
  vi.mocked(recentDrills).mockResolvedValue({ items: [], offline: false, has_more: false });
  vi.mocked(sendDrill).mockResolvedValueOnce(drill)
    .mockResolvedValueOnce({ ...drill, version: 1, rounds: [answered] })
    .mockRejectedValueOnce(new Error("连接中断"))
    .mockResolvedValueOnce({ ...drill, version: 2, rounds: [feedback, { ...round, question: "迁移题" }] });
  try {
    await act(async () => root.render(<Harness />));
    expect(sendDrill).not.toHaveBeenCalled();
    await click("开始两题短练");
    await click("20%");
    await click("有把握");
    await click("25%");
    expect(document.querySelector('.drill-confidence [aria-pressed="true"]')).toBeNull();
    await click("给我提示");
    await click("猜的");
    now = 1000;
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    now += 50000;
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    await click("暂停练习");
    expect(document.body.textContent).not.toContain("讲义原文");
    now += 50000;
    await click("百分比");
    expect(document.querySelector('[aria-pressed="true"]')?.textContent).toContain("25%");
    expect(document.body.textContent).toContain("考虑基数");
    expect(document.querySelector('.drill-confidence [aria-pressed="true"]')?.textContent).toBe("猜的");
    now += 1000;
    await click("提交答案");
    expect(sendDrill).toHaveBeenLastCalledWith("/d1/1/answer", answered.attempt, expect.anything());
    expect(changed).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain("猜对了");
    expect(localStorage.getItem("drill/d1/1")).toBeNull();
    const input = () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="我的解题思路"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(input(), "用原值");
      input().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("暂停练习");
    await click("百分比");
    expect(input().value).toBe("用原值");
    expect(sendDrill).toHaveBeenCalledTimes(2);
    await click("看反馈，练迁移");
    expect(input().value).toBe("用原值");
    expect(document.body.textContent).toContain("结束并看解析");
    await click("看反馈，练迁移");
    expect(sendDrill).toHaveBeenLastCalledWith("/d1/1/reflect", { reasoning: "用原值" }, expect.anything());
    expect(sessionStorage.getItem("drill/d1/1")).toBeNull();
    expect(document.body.textContent).toContain("迁移题");
    expect(document.querySelector('[aria-pressed="true"]')).toBeNull();
  } finally {
    act(() => root.unmount());
  }
});

it("从学情直达待复盘的题，模型离线也能主动结束并展开已有解析", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const answered = { ...round, attempt: { choice: 0, level: 0, changes: 0, elapsed_ms: 3000, confidence: "sure" as const }, correct: false };
  const pending = { ...drill, version: 1, rounds: [answered] };
  vi.mocked(recentDrills).mockResolvedValue({ items: [pending], offline: true, has_more: false });
  vi.mocked(sendDrill).mockResolvedValueOnce({ ...pending, version: 2, next_step: "独立推导一次", self_review: true,
    rounds: [{ ...answered, answer: 1, explanation: "按照原始基数计算", feedback: { pattern: "证据不足", feedback: "自主复盘" } }] });
  try {
    await act(async () => root.render(<DrillPractice seed={{ resumeId: "d1" }} onChanged={changed}
      onChat={vi.fn()} onBack={vi.fn()} onExcerptUsed={vi.fn()} />));
    expect(recentDrills).toHaveBeenCalledWith(expect.anything(), 0, "d1");
    expect(document.body.textContent).toContain("你最有把握的那一步");
    expect(document.body.textContent).not.toContain("按照原始基数计算");
    await click("结束并看解析");
    expect(sendDrill).toHaveBeenCalledWith("/d1/1/finish", { reasoning: "" }, expect.anything());
    expect(document.querySelector("details[open]")?.textContent).toContain("按照原始基数计算");
    expect(changed).not.toHaveBeenCalled();
    await click("加入日计划");
    expect(scheduleReview).not.toHaveBeenCalled();
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const day = [tomorrow.getFullYear(), String(tomorrow.getMonth() + 1).padStart(2, "0"), String(tomorrow.getDate()).padStart(2, "0")].join("-");
    expect(document.querySelector<HTMLInputElement>("#drill-plan-day")!.value).toContain("日");
    vi.mocked(scheduleReview).mockRejectedValueOnce(new Error("计划已满"))
      .mockResolvedValueOnce({ id: 1, day, text: "百分比 · 独立推导一次", done: false,
        scope: "day", progress: 0, month: null, evaluation: "", suggestion: "", created_at: "", updated_at: "" });
    await click("确认加入");
    expect(document.body.textContent).toContain("计划已满");
    await click("确认加入");
    expect(scheduleReview).toHaveBeenLastCalledWith(day, "百分比 · 独立推导一次");
    expect(document.body.textContent).toContain("已在日计划中");
    expect(changed).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
  }
});
