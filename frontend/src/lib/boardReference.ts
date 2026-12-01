import { getToolName, isToolUIPart } from "ai";
import type { UIMessage } from "ai";

import { textOf } from "./messages";

export interface BoardReferenceInfo {
  text: string;
  /** 提问里带的第一张图（题目照片）的 data URI。 */
  image?: string;
}

/** 题干太长时不要撑爆参照条，模型出的题本身也不会这么长。 */
const MAX_REFERENCE_CHARS = 4000;

function latestQuiz(messages: UIMessage[]): string | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.role !== "assistant") continue;
    for (let partIndex = message.parts.length - 1; partIndex >= 0; partIndex--) {
      const part = message.parts[partIndex];
      if (!isToolUIPart(part) || getToolName(part) !== "ask_question") continue;
      const input: unknown = "input" in part ? part.input : undefined;
      if (typeof input !== "object" || input === null || !("question" in input)) continue;
      const question = input.question;
      if (typeof question === "string" && question.trim() !== "") return question;
    }
  }
  return undefined;
}

/** 引用提问拼成的是 `> 原文` 加问题，参照里只留问题本身。 */
function withoutQuote(text: string): string {
  return text
    .split("\n")
    .filter((line) => !line.trimStart().startsWith(">"))
    .join("\n")
    .trim();
}

/** 全屏画板顶部参照什么：最近一次出的题，没有就用最近一条提问（带图就给图）。 */
export function boardReference(messages: UIMessage[]): BoardReferenceInfo | undefined {
  const quiz = latestQuiz(messages);
  if (quiz) return { text: quiz.slice(0, MAX_REFERENCE_CHARS) };

  const user = [...messages].reverse().find((message) => message.role === "user");
  if (!user) return undefined;
  const image = user.parts.find(
    (part) => part.type === "file" && part.mediaType.startsWith("image/"),
  );
  const text = withoutQuote(textOf(user));
  if (!text && !image) return undefined;
  return {
    text: text.slice(0, MAX_REFERENCE_CHARS),
    image: image?.type === "file" ? image.url : undefined,
  };
}
