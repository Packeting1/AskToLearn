/**
 * AI 的主动建议（`propose_action`）：前端只认白名单里的动作，点了「好」才由 `App` 打开对应的地方。
 * 后端同名的白名单在 `services/actions.py`，两边要一起改。
 */

import type { Capabilities } from "./api";
import { type LearningTab, reviewPrompt } from "./learning";

export const ACTION_NAMES = [
  "open_learning",
  "open_plan",
  "open_bank",
  "open_notebook",
  "open_profile",
  "open_settings",
  "start_review",
  "start_quiz",
  "new_conversation",
] as const;

export type ActionName = (typeof ACTION_NAMES)[number];

/** 界面自己发起的入口（欢迎页起手按钮）：不在后端白名单里，AI 提不了这些建议。 */
export type LocalAction = "open_exam";
export type UiAction = ActionName | LocalAction;

const MAX_TITLE = 40;
const MAX_DETAIL = 160;

export interface Suggestion {
  action: ActionName;
  title: string;
  detail: string;
}

export function isActionName(value: unknown): value is ActionName {
  return typeof value === "string" && (ACTION_NAMES as readonly string[]).includes(value);
}

/** 入参还没到齐（流式）、或者本来就不对时返回 undefined，卡片显示「这条建议无效」。 */
export function parseAction(input: unknown): Suggestion | undefined {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return undefined;
  const { action, title, detail } = input as Record<string, unknown>;
  if (!isActionName(action)) return undefined;
  if (typeof title !== "string" || typeof detail !== "string") return undefined;
  const trimmed = { title: title.trim(), detail: detail.trim() };
  const titleChars = Array.from(trimmed.title);
  const detailChars = Array.from(trimmed.detail);
  if (titleChars.length === 0 || titleChars.length > MAX_TITLE) return undefined;
  if (detailChars.length === 0 || detailChars.length > MAX_DETAIL) return undefined;
  return { action, ...trimmed };
}

/** 交回后端的决定：接受（界面已经过去了）或者忽略。 */
export interface ActionOutput {
  accepted: boolean;
}

export function parseActionOutput(output: unknown): ActionOutput | undefined {
  if (typeof output !== "object" || output === null || Array.isArray(output)) return undefined;
  const { accepted } = output as Record<string, unknown>;
  return typeof accepted === "boolean" ? { accepted } : undefined;
}

/** 接受之后卡片收成一行淡色记录，说的是去了哪里。 */
export const ACTION_DONE_LABELS: Record<ActionName, string> = {
  open_learning: "已打开我的学习",
  open_plan: "已打开学习计划",
  open_bank: "已打开真题",
  open_notebook: "已打开笔记本",
  open_profile: "已打开个人资料",
  open_settings: "已打开设置",
  start_review: "已开始复习",
  start_quiz: "已开始出题",
  new_conversation: "已开新对话",
};

/** 起点新会话的复习：没有到期知识点时给一句能用的开场白。 */
export const REVIEW_ANY_PROMPT = "帮我复习一下最近学过的东西，挑一个最要紧的出一题。";

export interface ActionContext {
  capabilities: Pick<Capabilities, "learning" | "bank" | "quiz">;
  /** 到期的知识点，复习开场白里列前几个。 */
  dueNames: string[];
}

/** 真题抽屉里能直接落到的页签。 */
export type BankTab = "exam";

/** 接受建议后要做的事：只调用界面上已有的入口，不新写业务。 */
export type ActionPlan =
  | { kind: "drawer"; name: "learning"; tab?: LearningTab }
  | { kind: "drawer"; name: "bank"; tab?: BankTab }
  | { kind: "drawer"; name: "notebook" }
  | { kind: "sheet"; view: "profile" | "settings" }
  | { kind: "conversation"; prompt?: string }
  | { kind: "unavailable"; message: string };

/** 这个动作在当前后端能力下能不能做；不能就说明一句，卡片不报错。 */
export function planAction(action: UiAction, context: ActionContext): ActionPlan {
  const { capabilities, dueNames } = context;
  switch (action) {
    case "open_learning":
      return capabilities.learning
        ? { kind: "drawer", name: "learning", tab: "learning" }
        : { kind: "unavailable", message: "这个后端还没开学习记录，「我的学习」现在用不了。" };
    case "open_plan":
      return capabilities.learning
        ? { kind: "drawer", name: "learning", tab: "plan" }
        : { kind: "unavailable", message: "这个后端还没开学习记录，学习计划现在用不了。" };
    case "open_bank":
      return capabilities.bank
        ? { kind: "drawer", name: "bank" }
        : { kind: "unavailable", message: "这个后端还没有导入真题题库。" };
    case "open_exam":
      return capabilities.bank
        ? { kind: "drawer", name: "bank", tab: "exam" }
        : { kind: "unavailable", message: "这个后端还没有导入真题题库。" };
    case "open_notebook":
      return capabilities.learning
        ? { kind: "drawer", name: "notebook" }
        : { kind: "unavailable", message: "这个后端还没开学习记录，笔记本现在用不了。" };
    case "open_profile":
      return { kind: "sheet", view: "profile" };
    case "open_settings":
      return { kind: "sheet", view: "settings" };
    case "start_review":
      return capabilities.learning
        ? { kind: "conversation", prompt: dueNames.length > 0 ? reviewPrompt(dueNames) : REVIEW_ANY_PROMPT }
        : { kind: "unavailable", message: "复习要用学习记录，这个后端还没开。" };
    case "start_quiz":
      return capabilities.quiz
        ? { kind: "conversation", prompt: "考我一道题。" }
        : { kind: "unavailable", message: "这个后端现在不能出题。" };
    case "new_conversation":
      return { kind: "conversation" };
  }
}
