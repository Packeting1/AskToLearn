// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TodayBrief, type TeacherBrief } from "./TodayBrief";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const roots: Root[] = [];

afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()));
  document.body.innerHTML = "";
});

function render(brief: Partial<TeacherBrief> = {}, handlers = { onReview: vi.fn(), onPlan: vi.fn() }) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() =>
    root.render(
      <TodayBrief
        brief={{
          now: new Date(2026, 0, 1, 9, 0, 0),
          dueCount: 0,
          examDaysLeft: null,
          returningDays: null,
          canReview: true,
          canPlan: true,
          ...brief,
        }}
        onReview={handlers.onReview}
        onPlan={handlers.onPlan}
      />,
    ),
  );
  return { host, ...handlers };
}

describe("TodayBrief", () => {
  it("到期复习和考试倒计时写成一行，点按钮交给外面", () => {
    const { host, onReview, onPlan } = render({ dueCount: 12, examDaysLeft: 9 });

    expect(host.textContent).toContain("上午好");
    expect(host.textContent).toContain("12 个知识点到期");
    expect(host.textContent).toContain("距考试 9 天");
    act(() => host.querySelector("button")?.click());
    expect(onReview).toHaveBeenCalledOnce();
    const buttons = [...host.querySelectorAll("button")];
    act(() => buttons[1]?.click());
    expect(onPlan).toHaveBeenCalledOnce();
  });

  it("隔天回来先打个招呼，记得上次停在哪", () => {
    const { host } = render({ returningDays: 3, lastConversationTitle: "极限与连续" });
    expect(host.textContent).toContain("欢迎回来");
    expect(host.textContent).toContain("上次停在《极限与连续》");
  });

  it("没有上次会话标题时退回到天数", () => {
    const { host } = render({ returningDays: 3 });
    expect(host.textContent).toContain("上次是 3 天前");
  });

  it("记得上次停在哪个界面，比会话标题更具体时用它", () => {
    const { host } = render({ returningDays: 3, lastPlace: "真题第 3 题" });
    expect(host.textContent).toContain("上次停在真题第 3 题");
  });

  it("回归时先接上次没做完的事", () => {
    const { host } = render({ returningDays: 3, openLoop: "数学二 2019 年第 3 题还没看完" });
    expect(host.textContent).toContain("先接上次的：数学二 2019 年第 3 题还没看完");
  });

  it("没有更紧迫的提醒时给下一步", () => {
    const { host } = render({ nextStep: "补完「刷 20 道极限」" });
    expect(host.textContent).toContain("下一步：补完「刷 20 道极限」");
  });

  it("只给一句最紧迫的提醒：考前三天 > 逾期", () => {
    const exam = render({ examDaysLeft: 3, overdue: 2 });
    expect(exam.host.textContent).toContain("最后几天");
    expect(exam.host.textContent).not.toContain("计划逾期");

    const overdue = render({ examDaysLeft: 30, overdue: 2 });
    expect(overdue.host.textContent).toContain("有 2 项计划逾期");
  });

  it("没有到期、没有倒计时、也没离开过时不占位置", () => {
    const { host } = render({ canReview: false, canPlan: false });
    expect(host.textContent).toBe("");
  });

  it("后端没有学习能力时不显示复习和计划按钮", () => {
    const { host } = render({ dueCount: 3, canReview: false, canPlan: false });
    expect(host.textContent).toContain("3 个知识点到期");
    expect(host.querySelector("button")).toBeNull();
  });
});
