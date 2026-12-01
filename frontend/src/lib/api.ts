import { type FetchLike, backendFetch, getConfig } from "./backend";

export interface Capabilities {
  vision: boolean;
  stt: boolean;
  tts: boolean;
}

export const NO_CAPABILITIES: Capabilities = { vision: false, stt: false, tts: false };

const backendRequest = backendFetch(getConfig);

async function failureMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (typeof body === "object" && body !== null && "detail" in body) {
      const { detail } = body as { detail: unknown };
      if (typeof detail === "string") return detail;
    }
  } catch {
    // 响应不是 JSON，使用下面的通用提示。
  }
  return `请求失败（HTTP ${response.status}）`;
}

async function ensureOk(response: Response): Promise<Response> {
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
    const body = (await response.json()) as Partial<Capabilities>;
    return { vision: body.vision === true, stt: body.stt === true, tts: body.tts === true };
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

export async function synthesize(
  text: string,
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<Blob> {
  const response = await ensureOk(
    await request("/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal,
    }),
  );
  return response.blob();
}
