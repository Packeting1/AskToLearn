import { type FetchLike, backendFetch, getConfig } from "./backend";
import type { ConversationSubject } from "./history";

/**
 * 让后端判断一条会话属于哪个学科、哪个考点（`POST /classify`）。
 *
 * 这只是一条"锦上添花"的后台请求：旧后端没有这个接口（404）、模型不可用（5xx）、
 * 超时、返回结构不认识，全部返回 null，调用方当作没有分类。绝不抛错、绝不弹提示。
 */

/** 分类请求最多等多久；超时就当没有分类，不挡聊天也不挡保存。 */
export const CLASSIFY_TIMEOUT_MS = 10_000;

/** 后端认的学科名（`other` 不在这里：它表示"分不出来"，按未分类处理）。 */
const SUBJECTS: Record<string, ConversationSubject> = {
  politics: "politics",
  math2: "math2",
  english2: "english2",
  cs408: "cs408",
};

/** 考点名最长留多少字，防止模型把一句话塞进分组标题。 */
export const TOPIC_MAX_CHARS = 20;

/** 请求体里第一条问题最多带多少字（后端限制 1–2000）。 */
const TEXT_MAX_CHARS = 2000;

export interface ClassifyResult {
  /** 一定是四个学科之一；`other` 不会被返回（那种情况返回 null）。 */
  subject: ConversationSubject;
  /** 考点名，可能为空字符串（后端没给出考点）。 */
  topic: string;
  confidence: number;
  source: "ai" | "heuristic";
}

export interface ClassifyInput {
  /** 会话里的第一条问题。 */
  text: string;
  /** 会话标题（可选，帮模型判断）。 */
  title?: string;
}

const backendRequest = backendFetch(getConfig);

/** 后端学科名 → 前端的学科；不认识的和 `other` 都是 null。 */
export function subjectOf(value: unknown): ConversationSubject | null {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(SUBJECTS, value)
    ? SUBJECTS[value]
    : null;
}

function topicOf(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, TOPIC_MAX_CHARS);
}

/** 校验后端响应；结构对不上（旧后端、被代理改写、字段缺失）就当作没有分类。 */
export function normalizeClassify(body: unknown): ClassifyResult | null {
  if (typeof body !== "object" || body === null) return null;
  const raw = body as Record<string, unknown>;
  const subject = subjectOf(raw.subject);
  if (!subject) return null;
  const confidence =
    typeof raw.confidence === "number" && Number.isFinite(raw.confidence)
      ? Math.min(1, Math.max(0, raw.confidence))
      : 0;
  return {
    subject,
    topic: topicOf(raw.topic),
    confidence,
    source: raw.source === "ai" ? "ai" : "heuristic",
  };
}

/** 问一次后端。任何失败都返回 null。 */
export async function classifyConversation(
  input: ClassifyInput,
  request: FetchLike = backendRequest,
  signal?: AbortSignal,
): Promise<ClassifyResult | null> {
  const text = input.text.trim();
  if (!text) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CLASSIFY_TIMEOUT_MS);
  const relay = () => controller.abort();
  signal?.addEventListener("abort", relay, { once: true });
  try {
    const response = await request("/classify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: text.slice(0, TEXT_MAX_CHARS),
        ...(input.title?.trim() ? { title: input.title.trim() } : {}),
      }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return normalizeClassify(await response.json());
  } catch {
    // 超时、断网、旧后端 404、响应不是 JSON：都按"没有分类"处理。
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", relay);
  }
}
