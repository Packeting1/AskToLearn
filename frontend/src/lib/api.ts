import { type FetchLike, backendFetch, getConfig } from "./backend";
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
    const response = await request("/capabilities", { signal });
    if (!response.ok) return NO_CAPABILITIES;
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
    };
  } catch {
    return NO_CAPABILITIES;
  }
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
