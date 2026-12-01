/** 前端执行或展示的工具（出题、询问、看画板、图示）的入参和结果。后端的约定见 AGENTS.md「出题与主动了解」。 */

import { type MindNode, parseOutline } from "./mindmap";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringList(value: unknown, min: number, max: number): string[] | undefined {
  if (!Array.isArray(value) || value.length < min || value.length > max) return undefined;
  return value.every((item) => typeof item === "string") ? (value as string[]) : undefined;
}

export interface Quiz {
  question: string;
  options: string[];
  /** 正确选项的下标。后端也会自己判对错，这里只用来立刻揭晓。 */
  answer: number;
  explanation: string;
  concept: string;
}

/** 入参不合法（流式没到齐、answer 越界）时返回 undefined，卡片显示"这道题出错了"。 */
export function parseQuiz(input: unknown): Quiz | undefined {
  if (!isRecord(input)) return undefined;
  const { question, answer, explanation, concept } = input;
  const options = stringList(input.options, 2, 5);
  if (!options || typeof question !== "string" || question === "") return undefined;
  if (typeof answer !== "number" || !Number.isInteger(answer)) return undefined;
  if (answer < 0 || answer >= options.length) return undefined;
  return {
    question,
    options,
    answer,
    explanation: typeof explanation === "string" ? explanation : "",
    concept: typeof concept === "string" ? concept : "",
  };
}

/** 交回后端的作答；`elapsed_ms` 缺省表示耗时不可信。 */
export type QuizOutput = { choice: number; elapsed_ms?: number } | { skipped: true };

export function parseQuizOutput(output: unknown): QuizOutput | undefined {
  if (!isRecord(output)) return undefined;
  if (output.skipped === true) return { skipped: true };
  return typeof output.choice === "number" ? { choice: output.choice } : undefined;
}
export interface BankAsk {
  questionId: string;
  concept: string;
}

/** 入参还没到齐（流式）时返回 undefined。 */
export function parseBankAsk(input: unknown): BankAsk | undefined {
  if (!isRecord(input) || typeof input.question_id !== "string" || input.question_id === "") return undefined;
  return { questionId: input.question_id, concept: typeof input.concept === "string" ? input.concept : "" };
}

/** 交回后端的真题作答：多选是下标数组。 */
export type BankAnswer = { choice: number | number[]; elapsed_ms?: number } | { skipped: true };

export function parseBankAnswer(output: unknown): BankAnswer | undefined {
  if (!isRecord(output)) return undefined;
  if (output.skipped === true) return { skipped: true };
  const { choice } = output;
  if (typeof choice === "number") return { choice };
  if (Array.isArray(choice) && choice.every((item) => typeof item === "number")) {
    return { choice: choice as number[] };
  }
  return undefined;
}

export interface Ask {
  question: string;
  options: string[];
  allowText: boolean;
}

export function parseAsk(input: unknown): Ask | undefined {
  if (!isRecord(input) || typeof input.question !== "string" || input.question === "") {
    return undefined;
  }
  const options = stringList(input.options ?? [], 0, 5);
  if (!options) return undefined;
  return { question: input.question, options, allowText: input.allow_text === true };
}

export interface Visual {
  title: string;
  html: string;
  height: number;
}

const DEFAULT_VISUAL_HEIGHT = 320;

/** 流式没到齐时 html 还不是字符串；组件对空内容会显示"图形内容无效"。 */
export function parseVisual(input: unknown): Visual | undefined {
  if (!isRecord(input) || typeof input.html !== "string") return undefined;
  return {
    title: typeof input.title === "string" && input.title !== "" ? input.title : "图示",
    html: input.html,
    height: typeof input.height === "number" ? input.height : DEFAULT_VISUAL_HEIGHT,
  };
}

export interface Mindmap {
  title: string;
  root: MindNode;
}

/** 大纲还没到齐或解析不出来时返回 undefined，卡片显示"导图内容无效"。 */
export function parseMindmap(input: unknown): Mindmap | undefined {
  if (!isRecord(input) || typeof input.outline !== "string") return undefined;
  const root = parseOutline(input.outline);
  if (!root) return undefined;
  return { title: typeof input.title === "string" && input.title !== "" ? input.title : "思维导图", root };
}

export type AskOutput = { choice?: number; text?: string } | { skipped: true };

export function parseAskOutput(output: unknown): AskOutput | undefined {
  if (!isRecord(output)) return undefined;
  if (output.skipped === true) return { skipped: true };
  const choice = typeof output.choice === "number" ? output.choice : undefined;
  const text = typeof output.text === "string" ? output.text : undefined;
  return choice === undefined && text === undefined ? undefined : { choice, text };
}

const NOTE_QUESTION_CHARS = 60;

/** 询问答完后消息里留的一行淡色小字；还没答完时没有。 */
export function askNote(input: unknown, output: unknown): string | undefined {
  const ask = parseAsk(input);
  const answer = parseAskOutput(output);
  if (!ask || !answer) return undefined;
  const chars = Array.from(ask.question.replace(/\s+/g, " ").trim());
  const question =
    chars.length > NOTE_QUESTION_CHARS ? `${chars.slice(0, NOTE_QUESTION_CHARS).join("")}…` : chars.join("");
  if ("skipped" in answer) return `AI 问了：${question}；你选择以后再说`;
  const picked = answer.choice === undefined ? undefined : ask.options[answer.choice];
  return `AI 问了：${question}；你答：${[picked, answer.text].filter(Boolean).join("，")}`;
}

export type ViewBoardOutput =
  | { kind: "binary"; media_type: string; data: string }
  | { empty: true };

export interface BoardSnapshot {
  /** 不带 `data:` 前缀的 base64。 */
  data: string;
  mediaType: string;
}

export function viewBoardOutput(image: BoardSnapshot | undefined): ViewBoardOutput {
  return image ? { kind: "binary", media_type: image.mediaType, data: image.data } : { empty: true };
}

export function isBinaryOutput(output: unknown): boolean {
  return isRecord(output) && output.kind === "binary";
}

export function isEmptyBoard(output: unknown): boolean {
  return isRecord(output) && output.empty === true;
}
