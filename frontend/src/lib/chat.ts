import { DefaultChatTransport } from "ai";

import { backendFetch, getConfig } from "./backend";
import type { ThinkingLevel } from "./prefs";

export const transport = new DefaultChatTransport({
  api: "/chat",
  fetch: backendFetch(getConfig),
});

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
