import { describe, expect, it } from "vitest";

import { NO_CAPABILITIES } from "./api";
import {
  ACTION_NAMES,
  parseAction,
  parseActionOutput,
  planAction,
} from "./actions";
import { reviewPrompt } from "./learning";

const SUGGESTION = {
  action: "open_plan",
  title: "把接下来两周的计划定下来",
  detail: "你刚做完一套卷，正好按这次的弱项排一下每天做什么。",
};

const context = (overrides: Partial<typeof NO_CAPABILITIES> = {}, dueNames: string[] = []) => ({
  capabilities: { ...NO_CAPABILITIES, ...overrides },
  dueNames,
});

describe("parseAction", () => {
  it("白名单里的动作、长度合规时原样读出", () => {
    expect(parseAction(SUGGESTION)).toEqual(SUGGESTION);
    for (const action of ACTION_NAMES) {
      expect(parseAction({ ...SUGGESTION, action })?.action).toBe(action);
    }
  });

  it("前后空白去掉", () => {
    expect(parseAction({ ...SUGGESTION, title: " 去计划 " })?.title).toBe("去计划");
  });

  it("不在白名单、还没到齐、超长都算无效", () => {
    expect(parseAction({ ...SUGGESTION, action: "delete_everything" })).toBeUndefined();
    expect(parseAction({ action: "open_plan" })).toBeUndefined();
    expect(parseAction({ ...SUGGESTION, title: "题".repeat(41) })).toBeUndefined();
    expect(parseAction({ ...SUGGESTION, detail: "去".repeat(161) })).toBeUndefined();
    expect(parseAction({ ...SUGGESTION, title: "   " })).toBeUndefined();
    expect(parseAction(undefined)).toBeUndefined();
    expect(parseAction("open_plan")).toBeUndefined();
    expect(parseAction([SUGGESTION])).toBeUndefined();
  });

  it("刚好 40 / 160 字是允许的", () => {
    expect(parseAction({ ...SUGGESTION, title: "题".repeat(40) })).toBeDefined();
    expect(parseAction({ ...SUGGESTION, detail: "去".repeat(160) })).toBeDefined();
  });
});

describe("parseActionOutput", () => {
  it("接受和忽略都读得出来，形状不对返回 undefined", () => {
    expect(parseActionOutput({ accepted: true })).toEqual({ accepted: true });
    expect(parseActionOutput({ accepted: false })).toEqual({ accepted: false });
    expect(parseActionOutput({ skipped: true })).toBeUndefined();
    expect(parseActionOutput(null)).toBeUndefined();
  });
});

describe("planAction", () => {
  it("学习关闭时学习、计划、笔记本、复习都是不可用，不是报错", () => {
    for (const action of ["open_learning", "open_plan", "open_notebook", "start_review"] as const) {
      const plan = planAction(action, context());
      expect(plan.kind).toBe("unavailable");
    }
  });

  it("学习打开后落到对应页签", () => {
    expect(planAction("open_learning", context({ learning: true }))).toEqual({
      kind: "drawer",
      name: "learning",
      tab: "learning",
    });
    expect(planAction("open_plan", context({ learning: true }))).toEqual({
      kind: "drawer",
      name: "learning",
      tab: "plan",
    });
    expect(planAction("open_notebook", context({ learning: true }))).toEqual({
      kind: "drawer",
      name: "notebook",
    });
  });

  it("题库没导入时真题入口不可用", () => {
    expect(planAction("open_bank", context()).kind).toBe("unavailable");
    expect(planAction("open_bank", context({ bank: true }))).toEqual({
      kind: "drawer",
      name: "bank",
    });
  });

  it("「做一套模拟考」落到真题抽屉的模拟考页签，没题库时说明一句", () => {
    expect(planAction("open_exam", context({ bank: true }))).toEqual({
      kind: "drawer",
      name: "bank",
      tab: "exam",
    });
    expect(planAction("open_exam", context()).kind).toBe("unavailable");
  });

  it("个人资料和设置总能打开", () => {
    expect(planAction("open_profile", context())).toEqual({ kind: "sheet", view: "profile" });
    expect(planAction("open_settings", context())).toEqual({ kind: "sheet", view: "settings" });
  });

  it("复习带上到期的知识点，一道都没有时给一句能用的开场白", () => {
    expect(
      planAction("start_review", context({ learning: true }, ["极限", "导数", "积分", "矩阵"])),
    ).toEqual({ kind: "conversation", prompt: reviewPrompt(["极限", "导数", "积分", "矩阵"]) });
    const fallback = planAction("start_review", context({ learning: true }));
    expect(fallback).toMatchObject({ kind: "conversation" });
    expect(fallback.kind === "conversation" && fallback.prompt).toContain("复习");
  });

  it("出题能力没有时不冒充能出题；新会话总可以", () => {
    expect(planAction("start_quiz", context()).kind).toBe("unavailable");
    expect(planAction("start_quiz", context({ quiz: true }))).toEqual({
      kind: "conversation",
      prompt: "考我一道题。",
    });
    expect(planAction("new_conversation", context())).toEqual({ kind: "conversation" });
  });
});
