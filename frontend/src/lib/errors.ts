// 后四个是流读到一半断开时各浏览器 / 运行时的说法。
const NETWORK_ERROR =
  /failed to fetch|networkerror|load failed|network request failed|network error|network connection was lost|terminated|econnreset/i;

export function describeMicError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError") {
      return "没有麦克风权限。请在系统或浏览器设置里允许 AskToLearn 使用麦克风。";
    }
    if (error.name === "NotFoundError" || error.name === "OverconstrainedError") {
      return "没有找到可用的麦克风。";
    }
  }
  return error instanceof Error ? error.message : "录音失败";
}

/** 后端的错误响应是 {"detail": "..."}，取出其中的说明。 */
export function detailOf(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || !("detail" in body)) return undefined;
  return typeof body.detail === "string" ? body.detail : undefined;
}

/** AI SDK 把非 2xx 响应的正文原样当作错误信息。 */
function detailInMessage(message: string): string | undefined {
  try {
    return detailOf(JSON.parse(message));
  } catch {
    return undefined; // 不是 JSON，按原文处理。
  }
}

export function isNetworkError(error: Error): boolean {
  return NETWORK_ERROR.test(error.message);
}

/** `online` 是系统报告的联网状态：断网时不必猜是不是后端没开。 */
export function describeError(error: Error, online = true): string {
  if (!online) return "当前没有网络连接。恢复网络后点“重试”。";
  if (isNetworkError(error)) {
    return "无法连接后端。请确认后端已启动，并在“设置”里检查后端地址。";
  }
  return detailInMessage(error.message) ?? error.message;
}
