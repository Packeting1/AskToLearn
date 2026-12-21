import type { UIMessage } from "ai";

import type { FetchLike } from "./backend";
import { backendRequest, call } from "./http";
import { awaitsAnswer, textOf } from "./messages";
import { stripGenerativeUi } from "./openui/fence";

/** 送去猜建议的对话：最近几轮、每轮截多长（和后端的上限一致）。 */
export const SUGGEST_TURNS = 6;
export const SUGGEST_TEXT_MAX = 1200;
/** 输入框上方只排一行气泡，再多就挤了。 */
export const SUGGEST_SHOWN = 3;

export interface SuggestTurn {
  role: "user" | "assistant";
  text: string;
}

/** 最近几轮的文字：图片、工具调用和思考都不参与猜测。 */
export function recentTurns(messages: UIMessage[], limit = SUGGEST_TURNS): SuggestTurn[] {
  const turns: SuggestTurn[] = [];
  for (const message of messages) {
    const role =
      message.role === "user" ? "user" : message.role === "assistant" ? "assistant" : undefined;
    if (!role) continue;
    const text = stripGenerativeUi(textOf(message)).trim().slice(0, SUGGEST_TEXT_MAX);
    if (text) turns.push({ role, text });
  }
  return turns.slice(-limit);
}

/** 最后一条已经回答完的消息 id：建议只挂在它下面，换了回答就换一批。有题在等学生作答时不给。 */
export function answeredId(messages: UIMessage[], status: string): string | undefined {
  if (status !== "ready") return undefined;
  const last = [...messages].reverse().find((message) => message.role !== "system");
  if (!last || last.role !== "assistant") return undefined;
  return textOf(last).trim() && !awaitsAnswer(last) ? last.id : undefined;
}

export async function fetchSuggestions(
  conversationId: string,
  turns: SuggestTurn[],
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<string[]> {
  if (turns.length === 0) return [];
  const response = await call(
    request,
    "/suggest",
    "POST",
    { conversation_id: conversationId, messages: turns },
    signal,
  );
  const body = (await response.json()) as { questions?: unknown };
  if (!Array.isArray(body.questions)) return [];
  return body.questions.filter(
    (item): item is string => typeof item === "string" && item.trim() !== "",
  );
}
