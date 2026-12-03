import { DefaultChatTransport } from "ai";

import { backendFetch, getConfig } from "./backend";
import type { DetailLevel, ThinkingLevel } from "./prefs";

/** AI 伴学老师需要的当前界面快照；全部可选，缺省表示不知道。 */
export type ViewScreen =
  | "chat"
  | "bank"
  | "learning"
  | "notebook"
  | "profile"
  | "settings"
  | "reader"
  | "exam";

export interface ViewState {
  screen: ViewScreen;
  /** 面板/抽屉里的页签，例如 plan、mistakes、exam。 */
  tab?: string;
  question_id?: string;
  exam_id?: string;
}

export interface QuizState {
  concept?: string;
  answered?: boolean;
  result?: "correct" | "wrong" | "skipped";
  attempts?: number;
}

export interface LearningState {
  due_count?: number;
  weak_topics?: string[];
  today_done?: number;
  today_total?: number;
  overdue?: number;
  exam_days_left?: number;
}

export interface SelectionState {
  text: string;
  source: "chat" | "file" | "question";
}

/** 随每次 /chat 请求带给后端的环境：模型据此知道有没有画板可看、学生在读什么、做到哪。 */
export interface ClientContext {
  board: { strokes: number; updated_at: string } | null;
  file: { name: string; page?: number } | null;
  /** 带时区偏移的本地时间。 */
  local_time: string;
  /** 标准细度不带。 */
  detail?: "brief" | "deep";
  view?: ViewState;
  quiz?: QuizState;
  learning?: LearningState;
  selection?: SelectionState;
}

export interface ClientContextState {
  board?: { strokes: number; updatedAt: number };
  file?: { name: string; page?: number };
  detail?: DetailLevel;
  view?: ViewState;
  quiz?: QuizState;
  learning?: LearningState;
  selection?: SelectionState;
}

const MAX_WEAK_TOPICS = 5;
const MAX_TOPIC = 30;
const MAX_SELECTION = 200;

/** 上限都在这里截断：观测只是提示，宁可少一点也不能让 /chat 失败。 */
function compactLearning(learning: LearningState): LearningState {
  const count = (value: number | undefined) =>
    value === undefined ? undefined : Math.max(0, Math.trunc(value));
  return {
    due_count: count(learning.due_count),
    today_done: count(learning.today_done),
    today_total: count(learning.today_total),
    overdue: count(learning.overdue),
    exam_days_left: count(learning.exam_days_left),
    weak_topics: learning.weak_topics
      ?.slice(0, MAX_WEAK_TOPICS)
      .map((topic) => Array.from(topic).slice(0, MAX_TOPIC).join("")),
  };
}

function compactSelection(selection: SelectionState): SelectionState | undefined {
  const text = selection.text.trim();
  if (!text) return undefined;
  return { text: Array.from(text).slice(0, MAX_SELECTION).join(""), source: selection.source };
}

const pad = (value: number, width = 2) => String(Math.abs(value)).padStart(width, "0");

/** 2026-12-01T09:30:00+08:00：toISOString 只给 UTC，模型要知道学生那里是几点。 */
export function localIso(date: Date): string {
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`
  );
}

export function clientContext(state: ClientContextState, now = new Date()): ClientContext {
  const { board, file, detail, view, quiz, learning, selection } = state;
  const trimmedSelection = selection ? compactSelection(selection) : undefined;
  return {
    ...(detail && detail !== "standard" ? { detail } : {}),
    board:
      board && board.strokes > 0
        ? { strokes: board.strokes, updated_at: new Date(board.updatedAt).toISOString() }
        : null,
    file: file ?? null,
    local_time: localIso(now),
    ...(view ? { view } : {}),
    ...(quiz
      ? {
          quiz: {
            ...quiz,
            attempts:
              quiz.attempts === undefined ? undefined : Math.min(20, Math.max(0, Math.trunc(quiz.attempts))),
          },
        }
      : {}),
    ...(learning ? { learning: compactLearning(learning) } : {}),
    ...(trimmedSelection ? { selection: trimmedSelection } : {}),
  };
}

/** 每个会话一个 transport；`getContext` 在每次发请求（包括自动续跑那次）时现取。 */
export function createTransport(getContext: () => ClientContext | undefined) {
  return new DefaultChatTransport({
    api: "/chat",
    fetch: backendFetch(getConfig),
    // 写了 prepare 就得自己带齐默认的字段（id、messages、trigger、messageId）。
    prepareSendMessagesRequest: ({ id, messages, body, trigger, messageId }) => ({
      body: { ...body, id, messages, trigger, messageId, client_context: getContext() },
    }),
  });
}

/**
 * 随这次请求额外带的字段。思考强度只在后端支持（deepseek 方言）时才发：
 * 换过后端、偏好里还留着别的档位时，别把每条请求都打成 400。
 * 选"默认"也不发，让后端用它配置的值。
 */
export function thinkingOptions(
  thinking: ThinkingLevel,
  supported: boolean,
): { body: { thinking: ThinkingLevel } } | undefined {
  return supported && thinking !== "default" ? { body: { thinking } } : undefined;
}
