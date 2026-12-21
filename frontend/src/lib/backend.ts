import { expireSession, getSession } from "./session";

/** 后端地址写死；客户端不再提供自定义连接设置。 */
export const BACKEND_URL = "https://yoswitassistant.mob-mob.com";

export interface BackendConfig {
  baseUrl: string;
}

/** 固定配置对象：引用稳定，可以直接放进依赖数组。 */
export const BACKEND_CONFIG: BackendConfig = { baseUrl: BACKEND_URL };

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export function getConfig(): BackendConfig {
  return BACKEND_CONFIG;
}

function resolveBackendUrl(baseUrl: string, path: string): URL {
  const base = new URL(`${baseUrl.replace(/\/+$/, "")}/`);
  const url = new URL(path.replace(/^\/(?!\/)/, ""), base);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) {
    throw new TypeError("请求地址不在已配置的后端目录内");
  }
  return url;
}

export function backendUrl(path: string, baseUrl: string = BACKEND_URL): string {
  return resolveBackendUrl(baseUrl, path).toString();
}

/**
 * 把相对路径请求发往固定后端。登录后只带用户会话 Bearer；没有会话（登录 / 注册 /
 * 验证码 / 头像）就不带凭证。遇到 401 自动清会话并通知界面回到登录页。
 */
export function backendFetch(
  readConfig: () => BackendConfig = getConfig,
  fetchImpl: FetchLike = (input, init) => fetch(input, init),
): FetchLike {
  return (input, init) => {
    if (input instanceof Request) {
      throw new TypeError("backendFetch 只接受路径字符串或 URL");
    }
    const { baseUrl } = readConfig();
    const url = resolveBackendUrl(baseUrl, String(input)).toString();
    const headers = new Headers(init?.headers);
    const session = getSession();
    if (session?.token) headers.set("Authorization", `Bearer ${session.token}`);
    const pending = fetchImpl(url, { ...init, headers });
    if (!session?.token) return pending;
    return pending.then((response) => {
      if (response.status === 401) expireSession();
      return response;
    });
  };
}

/** 半死的服务可能一直不回：超过这个时间就当作连不上。 */
const HEALTH_TIMEOUT_MS = 5_000;

export async function checkHealth(
  config: BackendConfig = BACKEND_CONFIG,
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
