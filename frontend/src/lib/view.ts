import type { ViewState } from "./chat";

/** 当前界面里模型需要知道的部分；全部来自已有的浮层/面板状态。 */
export interface ViewInputs {
  /** 打开着某场考试（成绩页回来重开的也算）。 */
  examId?: string;
  reader?: boolean;
  sheet?: "settings" | "profile" | "answers" | "exams";
  bankOpen?: boolean;
  bankTab?: string;
  bankQuestionId?: string;
  learningOpen?: boolean;
  learningTab?: string;
  notebookOpen?: boolean;
  libraryOpen?: boolean;
}

/**
 * 最上层界面。规则：整屏面板 > 阅读器 > 考试 > 抽屉 > 对话；
 * 只报页签和题号，不报答案、作答和设置内容。
 */
export function currentView(input: ViewInputs): ViewState {
  if (input.sheet === "settings") return { screen: "settings" };
  if (input.sheet) return { screen: "profile" };
  if (input.reader) return { screen: "reader" };
  if (input.examId) return { screen: "exam", exam_id: input.examId };
  if (input.bankOpen) {
    return {
      screen: "bank",
      ...(input.bankTab ? { tab: input.bankTab } : {}),
      ...(input.bankQuestionId ? { question_id: input.bankQuestionId } : {}),
    };
  }
  if (input.learningOpen) {
    return { screen: "learning", ...(input.learningTab ? { tab: input.learningTab } : {}) };
  }
  if (input.notebookOpen) return { screen: "notebook" };
  if (input.libraryOpen) return { screen: "reader", tab: "library" };
  return { screen: "chat" };
}
