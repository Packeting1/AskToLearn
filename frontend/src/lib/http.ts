import { ensureOk } from "./api";
import { type FetchLike, backendFetch, getConfig } from "./backend";

/** 所有 lib/* 共用的请求底座：地址与令牌读最新配置，非 2xx 统一翻成人话。 */
export const backendRequest = backendFetch(getConfig);

export async function call(
  request: FetchLike,
  path: string,
  method: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<Response> {
  const init: RequestInit = { method, signal };
  if (body !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(body);
  }
  return ensureOk(await request(path, init));
}

export async function getJson<T>(
  path: string,
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<T> {
  const response = await call(request, path, "GET", undefined, signal);
  return response.json() as Promise<T>;
}
