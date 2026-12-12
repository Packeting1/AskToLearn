import { describe, expect, it } from "vitest";

import { currentView } from "./view";

describe("currentView", () => {
  it("没有浮层时是对话", () => {
    expect(currentView({})).toEqual({ screen: "chat" });
  });

  it("整屏面板压过抽屉和阅读器", () => {
    expect(currentView({ sheet: "settings", reader: true, bankOpen: true })).toEqual({
      screen: "settings",
    });
    expect(currentView({ sheet: "answers", bankOpen: true })).toEqual({ screen: "profile" });
  });

  it("阅读器、考试各自成一层", () => {
    expect(currentView({ libraryOpen: true })).toEqual({ screen: "reader", tab: "library" });
    expect(currentView({ libraryOpen: true, reader: true })).toEqual({ screen: "reader" });
    expect(currentView({ reader: true, examId: "e1" })).toEqual({ screen: "reader" });
    expect(currentView({ examId: "e1" })).toEqual({ screen: "exam", exam_id: "e1" });
  });

  it("真题抽屉带上页签和当前题号", () => {
    expect(currentView({ bankOpen: true, bankTab: "exam", bankQuestionId: "q1" })).toEqual({
      screen: "bank",
      tab: "exam",
      question_id: "q1",
    });
    expect(currentView({ bankOpen: true })).toEqual({ screen: "bank" });
  });

  it("学习抽屉带上页签，笔记本不带页签", () => {
    expect(currentView({ learningOpen: true, learningTab: "plan" })).toEqual({
      screen: "learning",
      tab: "plan",
    });
    expect(currentView({ notebookOpen: true })).toEqual({ screen: "notebook" });
  });

  it("抽屉优先级：真题 > 学习 > 笔记本", () => {
    expect(
      currentView({ bankOpen: true, learningOpen: true, notebookOpen: true, bankTab: "practice" }),
    ).toEqual({ screen: "bank", tab: "practice" });
  });
});
