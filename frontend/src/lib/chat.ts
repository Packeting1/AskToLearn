import { DefaultChatTransport } from "ai";

import { backendFetch, getConfig } from "./backend";
import type { DetailLevel, ThinkingLevel } from "./prefs";

/** 随每次 /chat 请求带给后端的环境：模型据此知道有没有画板可看、学生在读什么。 */
export interface ClientContext {
  board: { strokes: number; updated_at: string } | null;
  file: { name: string; page?: number } | null;
  /** 带时区偏移的本地时间。 */
  local_time: string;
  /** 标准细度不带。 */
  detail?: "brief" | "deep";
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

export function clientContext(
  state: {
    board?: { strokes: number; updatedAt: number };
    file?: { name: string; page?: number };
    detail?: DetailLevel;
  },
  now = new Date(),
): ClientContext {
  const { board, file, detail } = state;
  return {
    ...(detail && detail !== "standard" ? { detail } : {}),
    board:
      board && board.strokes > 0
        ? { strokes: board.strokes, updated_at: new Date(board.updatedAt).toISOString() }
        : null,
    file: file ?? null,
    local_time: localIso(now),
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
