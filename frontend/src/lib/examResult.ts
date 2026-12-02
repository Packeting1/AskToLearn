import { letters } from "./bank";
import {
  type ExamAnswer,
  type ExamMistake,
  type TimeItem,
  chosenOf,
  formatSpent,
  mistakeAnswerLabel,
} from "./bankExam";
import type { QuestionBehavior } from "./examBehavior";

/** 成绩页的页签，顺序就是界面上的顺序；外面用下标控制当前页。 */
export const RESULT_TABS = ["overview", "analysis", "mistakes", "observation"] as const;
export type ResultTab = (typeof RESULT_TABS)[number];

export const RESULT_TAB_LABELS: Record<ResultTab, string> = {
  overview: "总览",
  analysis: "分析",
  mistakes: "失分题",
  observation: "观察",
};

/** 列表默认只露出这么多项，其余折叠到「展开全部」。 */
export const FOLD_LIMIT = 6;

export function clampTab(index: number): number {
  if (!Number.isFinite(index)) return 0;
  return Math.min(Math.max(Math.trunc(index), 0), RESULT_TABS.length - 1);
}

export function ratioOf(score: number, max: number): number {
  if (!(max > 0)) return 0;
  return Math.min(1, Math.max(0, score / max));
}

export type Tone = "low" | "mid" | "high";

export function toneOf(ratio: number): Tone {
  if (ratio < 0.5) return "low";
  if (ratio < 0.8) return "mid";
  return "high";
}

export function lostOf(item: { score: number; max: number }): number {
  return Math.max(0, item.max - item.score);
}

/** 按丢分从多到少排；丢分相同保持原来的顺序（后端按题数 / 名字给的）。 */
export function byLoss<T extends { score: number; max: number }>(items: T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => lostOf(b.item) - lostOf(a.item) || a.index - b.index)
    .map(({ item }) => item);
}

export function compareByLoss<T extends { lost: number }>(items: T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => b.item.lost - a.item.lost || a.index - b.index)
    .map(({ item }) => item);
}

export function splitFold<T>(items: T[], limit = FOLD_LIMIT): { head: T[]; rest: T[] } {
  return { head: items.slice(0, limit), rest: items.slice(limit) };
}

/** 用时从长到短；没记录用时的排最后。 */
export function slowestFirst(items: TimeItem[]): TimeItem[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => (b.item.elapsed_ms ?? -1) - (a.item.elapsed_ms ?? -1) || a.index - b.index)
    .map(({ item }) => item);
}

/** 观察正文按换行分段，空行不算一段。 */
export function paragraphs(text: string): string[] {
  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/** 折叠状态下的题干预览：去掉题图和多余空白，只给扫一眼用。 */
export function stemPreview(stem: string): string {
  return stem
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\$+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 一道题的作答过程摘要：停留、开始作答、改动、切走、草稿。 */
export function behaviorLine(behavior: QuestionBehavior | undefined): string {
  if (!behavior) return "";
  const parts = [`停留 ${formatSpent(behavior.view_ms)}`];
  if (behavior.first_input_ms !== null) parts.push(`${formatSpent(behavior.first_input_ms)}后开始作答`);
  if (behavior.edits > 0) parts.push(`改动 ${behavior.edits} 次`);
  if (behavior.focus_away > 0) parts.push(`切走 ${behavior.focus_away} 次`);
  if (behavior.board_used) parts.push("用了草稿");
  return parts.join(" · ");
}

export function yourAnswer(questionId: string, answers: Map<string, ExamAnswer>): string {
  const answer = answers.get(questionId);
  if (!answer) return "未答";
  const choices = chosenOf(answer);
  if (choices.length > 0) return letters(choices);
  const text = (answer.text ?? "").trim();
  if (text !== "") return text;
  return answer.image_path ? "图片作答" : "未答";
}

/** 「问 AI」预填的提问：题干、选项、我的作答和正确答案，不替学生发送。 */
export function mistakeDiscussionPrompt(examTitle: string, mistake: ExamMistake, mine: string): string {
  const options = mistake.options.map((option, index) => `${letters([index])}. ${option}`).join("\n");
  return [
    `这道题我在模拟考试（${examTitle}）里做错了，第 ${mistake.number} 题，考点：${mistake.topic}。`,
    mistake.stem,
    options,
    `我的作答：${mine}`,
    `正确答案：${mistakeAnswerLabel(mistake)}`,
    "请讲讲错在哪、正确思路是什么。",
  ]
    .filter((block) => block !== "")
    .join("\n\n");
}
