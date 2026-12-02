import { type FetchLike, backendFetch, getConfig } from "./backend";
import { call } from "./learning";

export interface Mistake {
  id: string;
  concept: string;
  question: string;
  options: string[];
  // 选择题是选项下标；主观题批改产生的错题是 {"text": ...}（参考答案 / 学生的作答）。
  answer: number | { text: string };
  choice: number | { text: string };
  explanation: string;
  at: string;
  resolved_at: string | null;
  /** 题库里的题目 id（批改/真题错题才有），有它就不用按题干搜索找回题目。 */
  question_id?: string | null;
}

export interface MistakeList {
  mistakes: Mistake[];
  open_total: number;
}

const backendRequest = backendFetch(getConfig);

/** 主观题错题没有选项，答案和作答都是文本。 */
export function isTextMistake(mistake: Mistake): boolean {
  return mistake.options.length === 0 && typeof mistake.answer !== "number";
}

export function textOf(value: number | { text: string }): string {
  return typeof value === "number" ? "" : value.text;
}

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
  if (isTextMistake(mistake)) {
    return [
      "这道主观题我做错了：",
      mistake.question,
      `我的答案：${textOf(mistake.choice)}`,
      `参考答案：${textOf(mistake.answer)}`,
      mistake.explanation ? `批改总结：${mistake.explanation}` : "",
      "请按采分点讲讲我漏了哪些点、该怎么补。",
    ]
      .filter(Boolean)
      .join("\n\n");
  }
  const options = mistake.options.map((option, index) => `${LETTERS[index]}. ${option}`).join("\n");
  return [
    "这道题我做错了：",
    mistake.question,
    options,
    `我选的是 ${LETTERS[mistake.choice as number]}，正确答案是 ${LETTERS[mistake.answer as number]}。请讲讲错在哪、正确思路是什么。`,
  ].join("\n\n");
}

/**
 * 批改产生的错题只留着题干快照，没有题目 id。回到题库按题干开头找回来，才能打开批改页。
 * 题库的 `q` 是题干子串匹配，取前 30 个字足够区分，再对一遍完整题干。
 */
export async function findQuestionId(
  stem: string,
  request: FetchLike = backendRequest,
): Promise<string | undefined> {
  const head = stem.replace(/\s+/g, " ").trim().slice(0, 30);
  if (head === "") return undefined;
  const response = await call(request, `/bank/questions?q=${encodeURIComponent(head)}&limit=5`, "GET");
  const body = (await response.json()) as { questions: { id: string; stem: string }[] };
  const exact = body.questions.find((question) => question.stem.trim() === stem.trim());
  return exact?.id ?? body.questions[0]?.id;
}
