export interface BackendConfig {
  baseUrl: string;
  token: string;
}

export const DEFAULT_BASE_URL: string =
  import.meta.env.VITE_BACKEND_URL ?? "http://127.0.0.1:8000";

const STORAGE_KEY = "asktolearn.backend";

type ReadableStorage = Pick<Storage, "getItem">;
type WritableStorage = Pick<Storage, "setItem">;

export function normalizeBaseUrl(input: string): string {
  const trimmed = input.trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_BASE_URL;
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

/** 用户是否保存过连接设置。iPad 上没有本机后端，首次启动要先让用户填地址。 */
export function hasSavedConfig(storage: ReadableStorage): boolean {
  try {
    return storage.getItem(STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

export function loadConfig(storage: ReadableStorage): BackendConfig {
  const fallback: BackendConfig = { baseUrl: DEFAULT_BASE_URL, token: "" };
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return fallback;
    const { baseUrl, token } = parsed as Record<string, unknown>;
    return {
      baseUrl: typeof baseUrl === "string" ? normalizeBaseUrl(baseUrl) : fallback.baseUrl,
      token: typeof token === "string" ? token : "",
    };
  } catch {
    return fallback;
  }
}

export function saveConfig(storage: WritableStorage, config: BackendConfig): BackendConfig {
  const normalized = { baseUrl: normalizeBaseUrl(config.baseUrl), token: config.token.trim() };
  storage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  return normalized;
}

let current: BackendConfig | undefined;

export function getConfig(): BackendConfig {
  current ??= loadConfig(localStorage);
  return current;
}

export function updateConfig(config: BackendConfig): BackendConfig {
  current = saveConfig(localStorage, config);
  return current;
}

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function resolveBackendUrl(baseUrl: string, path: string): URL {
  const base = new URL(`${baseUrl.replace(/\/+$/, "")}/`);
  const url = new URL(path.replace(/^\/(?!\/)/, ""), base);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) {
    throw new TypeError("请求地址不在已配置的后端目录内");
  }
  return url;
}

/**
 * 把相对路径请求发往当前配置的后端，并附带访问令牌。
 * 每次调用都读取最新配置，所以在设置里改地址后不需要重建聊天会话。
 */
export function backendFetch(
  readConfig: () => BackendConfig,
  fetchImpl: FetchLike = (input, init) => fetch(input, init),
): FetchLike {
  return (input, init) => {
    if (input instanceof Request) {
      throw new TypeError("backendFetch 只接受路径字符串或 URL");
    }
    const { baseUrl, token } = readConfig();
    const url = resolveBackendUrl(baseUrl, String(input)).toString();
    const headers = new Headers(init?.headers);
    if (token) headers.set("Authorization", `Bearer ${token}`);
    return fetchImpl(url, { ...init, headers });
  };
}

/** 半死的服务可能一直不回：超过这个时间就当作连不上。 */
const HEALTH_TIMEOUT_MS = 5_000;

export async function checkHealth(
  config: BackendConfig,
  signal?: AbortSignal,
): Promise<boolean> {
  const request = new AbortController();
  if (signal?.aborted) return false;
  const timer = setTimeout(() => request.abort(), HEALTH_TIMEOUT_MS);
  const cancel = () => request.abort();
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    const response = await fetch(resolveBackendUrl(config.baseUrl, "/health").toString(), {
      signal: request.signal,
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}
