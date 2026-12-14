/**
 * AI 的主动建议（`propose_action`）：前端只认白名单里的动作，点了「好」才由 `App` 打开对应的地方。
 * 后端同名的白名单在 `services/actions.py`，两边要一起改。
 *
 * 参数只用来把学生送到更准的位置（某年某题、某个页签），不改变「先建议、后确认」的规则。
 */

import type { Capabilities } from "./api";
import { type Subject, subjectLabel } from "./bank";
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
  "add_review_concept",
  "bookmark_answer",
] as const;

export type ActionName = (typeof ACTION_NAMES)[number];

/** 界面自己发起的入口（欢迎页起手按钮）：不在后端白名单里，AI 提不了这些建议。 */
export type LocalAction = "open_exam";
export type UiAction = ActionName | LocalAction;

const MAX_TITLE = 40;
const MAX_DETAIL = 160;
const MAX_TOPIC = 30;
const MAX_KIND = 20;
const MAX_QUESTION_ID = 80;
const MAX_TAB = 20;
const MAX_CONCEPT = 30;
const MAX_CONCEPTS = 10;
const MAX_TEXT = 1000;

const SUBJECT_IDS: readonly Subject[] = ["politics", "math2", "english2", "cs408"];
const TAB_IDS = ["practice", "papers", "exam", "stats"] as const;
type BankTab = (typeof TAB_IDS)[number];
const LEARNING_TABS: readonly LearningTab[] = ["learning", "mistakes", "plan"];
const PROFILE_TABS = ["analysis", "memory", "answers", "exams"] as const;
type ProfileTab = (typeof PROFILE_TABS)[number];
type ProfileFocus = Extract<ProfileTab, "analysis" | "memory">;
const SETTINGS_TABS = [
  "connection",
  "theme",
  "font",
  "detail",
  "thinking",
  "shortcut",
  "speech",
  "glanceQuiet",
  "glanceGap",
] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number];

export interface SuggestionParams {
  /** 题库年份；只在真题相关动作上有意义。 */
  year?: number;
  subject?: Subject;
  topic?: string;
  kind?: string;
  questionId?: string;
  /** `YYYY-MM-DD`，计划定位用。 */
  date?: string;
  tab?: string;
  concept?: string;
  concepts?: string[];
  /** 要收藏的一段回答；只给 `bookmark_answer`。 */
  text?: string;
}

export interface Suggestion extends SuggestionParams {
  objective?: string;
  action: ActionName;
  title: string;
  detail: string;
}

export function isActionName(value: unknown): value is ActionName {
  return typeof value === "string" && (ACTION_NAMES as readonly string[]).includes(value);
}

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return Array.from(trimmed).slice(0, max).join("");
}

function integer(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    return undefined;
  }
  return value;
}

function paramsOf(input: Record<string, unknown>): SuggestionParams {
  const subject = SUBJECT_IDS.find((item) => item === input.subject);
  const date = text(input.date, 10);
  const year = integer(input.year, 1990, 2100);
  const concepts = Array.isArray(input.concepts)
    ? input.concepts
        .slice(0, MAX_CONCEPTS)
        .map((item) => text(item, MAX_CONCEPT))
        .filter((item): item is string => item !== undefined)
    : undefined;
  return {
    ...(year === undefined ? {} : { year }),
    ...(subject ? { subject } : {}),
    ...(text(input.topic, MAX_TOPIC) ? { topic: text(input.topic, MAX_TOPIC) } : {}),
    ...(text(input.kind, MAX_KIND) ? { kind: text(input.kind, MAX_KIND) } : {}),
    ...(text(input.question_id, MAX_QUESTION_ID)
      ? { questionId: text(input.question_id, MAX_QUESTION_ID) }
      : {}),
    ...(date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? { date } : {}),
    ...(text(input.tab, MAX_TAB) ? { tab: text(input.tab, MAX_TAB) } : {}),
    ...(text(input.concept, MAX_CONCEPT) ? { concept: text(input.concept, MAX_CONCEPT) } : {}),
    ...(concepts && concepts.length > 0 ? { concepts } : {}),
    ...(text(input.text, MAX_TEXT) ? { text: text(input.text, MAX_TEXT) } : {}),
  };
}

/** 入参还没到齐（流式）、或者本来就不对时返回 undefined，卡片显示「这条建议无效」。 */
export function parseAction(input: unknown): Suggestion | undefined {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return undefined;
  const body = input as Record<string, unknown>;
  const { action, title, detail } = body;
  if (!isActionName(action)) return undefined;
  if (typeof title !== "string" || typeof detail !== "string") return undefined;
  const trimmed = { title: title.trim(), detail: detail.trim() };
  const titleChars = Array.from(trimmed.title);
  const detailChars = Array.from(trimmed.detail);
  if (titleChars.length === 0 || titleChars.length > MAX_TITLE) return undefined;
  if (detailChars.length === 0 || detailChars.length > MAX_DETAIL) return undefined;
  return { action, ...trimmed, ...paramsOf(body) };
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
  add_review_concept: "已加入复习",
  bookmark_answer: "已收藏到笔记本",
};

/** 建议卡上确认按钮的文案：写入类动作说清楚要做什么。 */
export const ACTION_CONFIRM_LABELS: Partial<Record<ActionName, string>> = {
  add_review_concept: "好，加入复习",
  bookmark_answer: "好，收藏",
};

/** 起点新会话的复习：没有到期知识点时给一句能用的开场白。 */
export const REVIEW_ANY_PROMPT = "帮我复习一下最近学过的东西，挑一个最要紧的出一题。";

export interface ActionContext {
  capabilities: Pick<Capabilities, "learning" | "bank" | "quiz">;
  /** 到期的知识点，复习开场白里列前几个。 */
  dueNames: string[];
}

/** 真题抽屉里能直接落到的页签。 */
export type { BankTab };

export interface BankFilters {
  subject?: Subject;
  year?: number;
  topic?: string;
  kind?: string;
}

/** 接受建议后要做的事：只调用界面上已有的入口，不新写业务。 */
export type ActionPlan =
  | { kind: "drawer"; name: "learning"; tab?: LearningTab; date?: string }
  | { kind: "drawer"; name: "bank"; tab?: BankTab; filters?: BankFilters; questionId?: string }
  | { kind: "drawer"; name: "notebook"; query?: string }
  | { kind: "sheet"; view: "profile"; focus?: ProfileFocus }
  | { kind: "sheet"; view: "answers" | "exams" }
  | { kind: "sheet"; view: "settings"; focus?: SettingsTab }
  | { kind: "conversation"; prompt?: string }
  | { kind: "review"; concept: string }
  | { kind: "bookmark"; text: string }
  | { kind: "unavailable"; message: string };

function tabOf<T extends string>(value: string | undefined, allowed: readonly T[]): T | undefined {
  return allowed.find((item) => item === value);
}

/** 这个动作在当前后端能力下能不能做；不能就说明一句，卡片不报错。 */
export function planAction(
  action: UiAction,
  context: ActionContext,
  params: SuggestionParams = {},
): ActionPlan {
  const { capabilities, dueNames } = context;
  switch (action) {
    case "open_learning":
      return capabilities.learning
        ? {
            kind: "drawer",
            name: "learning",
            tab: tabOf(params.tab, LEARNING_TABS) ?? "learning",
          }
        : { kind: "unavailable", message: "这个后端还没开学习记录，「我的学习」现在用不了。" };
    case "open_plan":
      return capabilities.learning
        ? {
            kind: "drawer",
            name: "learning",
            tab: "plan",
            ...(params.date ? { date: params.date } : {}),
          }
        : { kind: "unavailable", message: "这个后端还没开学习记录，学习计划现在用不了。" };
    case "open_bank": {
      if (!capabilities.bank) return { kind: "unavailable", message: "这个后端还没有导入真题题库。" };
      const tab = tabOf(params.tab, TAB_IDS);
      const filters: BankFilters = {
        ...(params.subject ? { subject: params.subject } : {}),
        ...(params.year !== undefined ? { year: params.year } : {}),
        ...(params.topic ? { topic: params.topic } : {}),
        ...(params.kind ? { kind: params.kind } : {}),
      };
      const hasFilters = Object.keys(filters).length > 0;
      const resolved = tab ?? (params.questionId || hasFilters ? "practice" : undefined);
      return {
        kind: "drawer",
        name: "bank",
        ...(resolved ? { tab: resolved } : {}),
        ...(hasFilters ? { filters } : {}),
        ...(params.questionId ? { questionId: params.questionId } : {}),
      };
    }
    case "open_exam":
      return capabilities.bank
        ? { kind: "drawer", name: "bank", tab: "exam" }
        : { kind: "unavailable", message: "这个后端还没有导入真题题库。" };
    case "open_notebook":
      return capabilities.learning
        ? { kind: "drawer", name: "notebook", ...(params.concept ? { query: params.concept } : {}) }
        : { kind: "unavailable", message: "这个后端还没开学习记录，笔记本现在用不了。" };
    case "open_profile": {
      const tab = tabOf(params.tab, PROFILE_TABS);
      if (tab === "answers" || tab === "exams") return { kind: "sheet", view: tab };
      return { kind: "sheet", view: "profile", ...(tab ? { focus: tab } : {}) };
    }
    case "open_settings": {
      const focus = tabOf(params.tab, SETTINGS_TABS);
      return { kind: "sheet", view: "settings", ...(focus ? { focus } : {}) };
    }
    case "start_review": {
      if (!capabilities.learning) {
        return { kind: "unavailable", message: "复习要用学习记录，这个后端还没开。" };
      }
      const names = params.concepts && params.concepts.length > 0 ? params.concepts : dueNames;
      return {
        kind: "conversation",
        prompt: names.length > 0 ? reviewPrompt(names) : REVIEW_ANY_PROMPT,
      };
    }
    case "start_quiz": {
      if (!capabilities.quiz) return { kind: "unavailable", message: "这个后端现在不能出题。" };
      const concept = params.concept ?? params.topic;
      const prompt = concept
        ? `考我一道关于「${concept}」的题。`
        : params.subject
          ? `从历年真题里挑一道${subjectLabel(params.subject)}的题考我。`
          : "考我一道题。";
      return { kind: "conversation", prompt };
    }
    case "new_conversation":
      return { kind: "conversation" };
    case "add_review_concept":
      return capabilities.learning && params.concept
        ? { kind: "review", concept: params.concept }
        : {
            kind: "unavailable",
            message: capabilities.learning
              ? "这条建议没带知识点，换个方式再说一次。"
              : "加入复习要用学习记录，这个后端还没开。",
          };
    case "bookmark_answer":
      return capabilities.learning && params.text
        ? { kind: "bookmark", text: params.text }
        : {
            kind: "unavailable",
            message: capabilities.learning
              ? "这条建议没带要收藏的内容。"
              : "收藏要用笔记本，这个后端还没开。",
          };
  }
}
