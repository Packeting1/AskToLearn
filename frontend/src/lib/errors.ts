const NETWORK_ERROR = /failed to fetch|networkerror|load failed|network request failed/i;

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

/** AI SDK 把非 2xx 响应的正文原样当作错误信息，后端的错误是 {"detail": "..."}。 */
function detailOf(message: string): string | undefined {
  try {
    const body: unknown = JSON.parse(message);
    if (typeof body === "object" && body !== null && "detail" in body) {
      const { detail } = body as { detail: unknown };
      if (typeof detail === "string") return detail;
    }
  } catch {
    // 不是 JSON，按原文处理。
  }
  return undefined;
}

export function describeError(error: Error): string {
  if (NETWORK_ERROR.test(error.message)) {
    return "无法连接后端。请确认后端已启动，并在“设置”里检查后端地址。";
  }
  return detailOf(error.message) ?? error.message;
}
