import { type FetchLike, backendFetch, getConfig } from "./backend";
import type { LearningState, ViewState } from "./chat";
import { detailOf } from "./errors";

export interface Capabilities {
  vision: boolean;
  stt: boolean;
  tts: boolean;
  /** 能不能按每条消息选思考强度（只有 deepseek 方言支持）。 */
  thinking: boolean;
  /** 出选择题（ask_question）。 */
  quiz: boolean;
  /** 在回答里画互动图（show_visual）。 */
  visual: boolean;
  /** 模型能请求看一眼画板。 */
  boardView: boolean;
  /** 模型能弹出问题了解学生情况。 */
  askStudent: boolean;
  /** 后端开了记忆，"我的学习"（掌握度、画像、笔记）可用。 */
  learning: boolean;
  /** 后端能看一眼画板、指出明显的错误（画板旁观）。 */
  boardGlance: boolean;
  /** 后端导入了历年真题题库。 */
  bank: boolean;
  /** 后端配置了嵌入服务，真题可以按意思搜（否则只有关键词）。 */
  embedding: boolean;
  /** 后端能在回答结束后猜几个追问（输入框上方的建议）。 */
  suggest: boolean;
  /** 后端能在做题/卡住时给一句提示（POST /assist）。 */
  assist: boolean;
}

export const NO_CAPABILITIES: Capabilities = {
  vision: false,
  stt: false,
  tts: false,
  thinking: false,
  quiz: false,
  visual: false,
  boardView: false,
  askStudent: false,
  learning: false,
  boardGlance: false,
  bank: false,
  embedding: false,
  suggest: false,
  assist: false,
};

const backendRequest = backendFetch(getConfig);

async function failureMessage(response: Response): Promise<string> {
  try {
    const detail = detailOf(await response.json());
    if (detail) return detail;
  } catch {
    // 响应不是 JSON，使用下面的通用提示。
  }
  return `请求失败（HTTP ${response.status}）`;
}

export async function ensureOk(response: Response): Promise<Response> {
  if (!response.ok) throw new Error(await failureMessage(response));
  return response;
}

/** 后端不可用或令牌不对时视为"没有任何额外功能"，界面隐藏对应按钮。 */
export async function fetchCapabilities(
  request: FetchLike = backendRequest,
  signal?: AbortSignal,
): Promise<Capabilities> {
  try {
    return await readCapabilities(request, signal);
  } catch {
    return NO_CAPABILITIES;
  }
}

/** 设置页需要区分服务可达、鉴权失败和功能未启用。 */
export async function readCapabilities(
  request: FetchLike,
  signal?: AbortSignal,
): Promise<Capabilities> {
  const response = await ensureOk(await request("/capabilities", { signal }));
  const body = (await response.json()) as Record<string, unknown>;
  return {
    vision: body.vision === true,
    stt: body.stt === true,
    tts: body.tts === true,
    thinking: body.thinking === true,
    quiz: body.quiz === true,
    visual: body.visual === true,
    boardView: body.board_view === true,
    askStudent: body.ask_student === true,
    learning: body.learning === true,
    boardGlance: body.board_glance === true,
    bank: body.bank === true,
    embedding: body.embedding === true,
    suggest: body.suggest === true,
    assist: body.assist === true,
  };
}

export async function transcribe(
  wav: Blob,
  request: FetchLike = backendRequest,
  signal?: AbortSignal,
): Promise<string> {
  const response = await ensureOk(
    await request("/stt", {
      method: "POST",
      headers: { "Content-Type": wav.type || "audio/wav" },
      body: wav,
      signal,
    }),
  );
  const body = (await response.json()) as { text?: unknown };
  return typeof body.text === "string" ? body.text : "";
}

/**
 * 让模型看一眼画板：没发现明显错误、超时或出错时返回 null。
 * `context` 是最近几轮对话（学生的问题 + AI 的解答），旁观拿它对照画板上的推导。
 */
export async function boardGlance(
  image: string,
  question?: string,
  context?: string,
  request: FetchLike = backendRequest,
  signal?: AbortSignal,
): Promise<string | null> {
  const response = await ensureOk(
    await request("/board/glance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image, question, context }),
      signal,
    }),
  );
  const body = (await response.json()) as { note?: unknown };
  return typeof body.note === "string" && body.note.trim() ? body.note.trim() : null;
}

export type AssistTrigger =
  | "hint_request"
  | "stuck_question"
  | "repeated_wrong"
  | "hesitation"
  | "overdue_plan"
  | "exam_soon"
  | "returning"
  | "selection_confusion"
  | "save_failed";

export interface AssistInput {
  trigger: AssistTrigger;
  /** 提示阶梯：1 方向、2 方法、3 关键步骤。 */
  level?: 1 | 2 | 3;
  question?: string;
  options?: string[];
  concept?: string;
  elapsed_ms?: number;
  excerpt?: string;
  view?: ViewState;
  learning?: LearningState;
}

/**
 * 让老师给一句提示。后端限流、超时或模型没把握时返回 null；
 * 网络/HTTP 错误照常抛出，由调用方决定是否忽略。
 */
export async function fetchAssist(
  input: AssistInput,
  request: FetchLike = backendRequest,
  signal?: AbortSignal,
): Promise<string | null> {
  const response = await ensureOk(
    await request("/assist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal,
    }),
  );
  const body = (await response.json()) as { hint?: unknown };
  return typeof body.hint === "string" && body.hint.trim() ? body.hint.trim() : null;
}

/** 合成一句话。返回的字节流边合成边到达，格式见 `WavStreamDecoder`。 */
export async function synthesize(
  text: string,
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<ReadableStream<Uint8Array>> {
  const response = await ensureOk(
    await request("/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal,
    }),
  );
  if (!response.body) throw new Error("当前环境不支持流式读取音频");
  return response.body;
}
