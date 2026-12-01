import { type FetchLike, backendFetch, getConfig } from "./backend";
import { call } from "./learning";

export interface Mistake {
  id: string;
  concept: string;
  question: string;
  options: string[];
  answer: number;
  choice: number;
  explanation: string;
  at: string;
  resolved_at: string | null;
}

export interface MistakeList {
  mistakes: Mistake[];
  open_total: number;
}

const backendRequest = backendFetch(getConfig);

export async function fetchMistakes(
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<MistakeList> {
  return (await call(request, "/learning/mistakes", "GET", undefined, signal)).json();
}

/** 服务端判对错；`elapsed_ms` 只在学生亲眼看到题目时才带。 */
export async function answerMistake(
  id: string,
  choice: number,
  elapsedMs?: number,
  request: FetchLike = backendRequest,
): Promise<boolean> {
  const body = elapsedMs === undefined ? { choice } : { choice, elapsed_ms: elapsedMs };
  const response = await call(request, `/learning/mistakes/${encodeURIComponent(id)}/answer`, "POST", body);
  return ((await response.json()) as { correct: boolean }).correct;
}

export async function deleteMistake(id: string, request: FetchLike = backendRequest) {
  await call(request, `/learning/mistakes/${encodeURIComponent(id)}`, "DELETE");
}

const LETTERS = "ABCDE";

export function mistakePrompt(mistake: Mistake): string {
  const options = mistake.options.map((option, index) => `${LETTERS[index]}. ${option}`).join("\n");
  return [
    "这道题我做错了：",
    mistake.question,
    options,
    `我选的是 ${LETTERS[mistake.choice]}，正确答案是 ${LETTERS[mistake.answer]}。请讲讲错在哪、正确思路是什么。`,
  ].join("\n\n");
}
