import { ensureOk } from "./api";
import { type FetchLike, backendFetch, getConfig } from "./backend";

/** 一条作答记录；老库没有存题目快照，题干那几项是 null。 */
export interface AnswerRecord {
  /** 就是出题工具调用的 tool_call_id。 */
  id: string;
  concept: string;
  correct: boolean;
  elapsed_ms: number | null;
  at: string;
  question: string | null;
  options: string[] | null;
  answer: number | null;
  choice: number | null;
  explanation: string | null;
}

/** 带完整快照的记录，能拿来做"再做一遍 / 问问 AI"。 */
export type AnswerSnapshot = AnswerRecord & {
  question: string;
  options: string[];
  answer: number;
  choice: number;
};

export interface AnswerPage {
  items: AnswerRecord[];
  total: number;
}

export interface AnswerQuery {
  concept?: string;
  correct?: boolean;
  limit?: number;
  /** 上一页最早一条的时间，往下翻页用。 */
  before?: string;
}

export const ANSWERS_PAGE = 20;

const LETTERS = "ABCDE";

const backendRequest = backendFetch(getConfig);

/** 后端没有作答记录接口（旧版本 404、记忆没开 501）时返回 undefined。 */
export async function fetchAnswers(
  query: AnswerQuery = {},
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<AnswerPage | undefined> {
  const params = new URLSearchParams();
  if (query.concept) params.set("concept", query.concept);
  if (query.correct !== undefined) params.set("correct", String(query.correct));
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.before) params.set("before", query.before);
  const path = params.size > 0 ? `/learning/answers?${params}` : "/learning/answers";
  const response = await request(path, { signal });
  if (response.status === 404 || response.status === 501) return undefined;
  return (await ensureOk(response)).json();
}

export function hasSnapshot(record: AnswerRecord): record is AnswerSnapshot {
  return (
    record.question !== null &&
    record.options !== null &&
    record.options.length > 0 &&
    record.answer !== null &&
    record.choice !== null
  );
}

/** 选项前面加个字母，和出题卡的 A/B/C 对上。 */
export function optionLine(option: string, index: number): string {
  return `${LETTERS[index] ?? index + 1}. ${option}`;
}

/** "再做一遍"只要题目，别把答案漏在输入框里；"问问 AI"要带上当时选了什么。 */
export function answerPrompt(record: AnswerSnapshot, mode: "redo" | "explain"): string {
  const options = record.options.map(optionLine).join("\n");
  if (mode === "redo") {
    return [
      "这道题我想再做一遍，先不要公布答案：",
      record.question,
      options,
      `我上次选的是 ${LETTERS[record.choice]}。`,
    ].join("\n\n");
  }
  return [
    "这道题我想弄明白：",
    record.question,
    options,
    `我选的是 ${optionLine(record.options[record.choice], record.choice)}，正确答案是 ${optionLine(
      record.options[record.answer],
      record.answer,
    )}。请讲讲我错在哪、正确思路是什么。`,
  ].join("\n\n");
}
