import type { UIMessage } from "ai";

import { awaitsAnswer, textOf } from "./messages";

export interface FollowUp {
  label: string;
  /** 点击后发出的提问。 */
  text: string;
}

export const FOLLOW_UPS: readonly FollowUp[] = [
  { label: "再讲简单点", text: "再讲得简单一点，用更通俗的话。" },
  { label: "举个例子", text: "举一个具体的例子。" },
  { label: "考我一道题", text: "围绕刚才讲的内容，考我一道题。" },
];

/**
 * 回答末尾的一键追问：只给已经生成完、有正文、且没有题在等学生作答的最后一条助手回答。
 * 返回它的 id，调用方据此只在这一条下面显示。
 */
export function followUpTarget(messages: UIMessage[], busy: boolean): string | undefined {
  const last = messages[messages.length - 1];
  if (busy || last?.role !== "assistant") return undefined;
  if (textOf(last) === "" || awaitsAnswer(last)) return undefined;
  return last.id;
}
