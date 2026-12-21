import { ensureOk } from "./api";
import { type FetchLike, backendFetch, getConfig } from "./backend";
import type { AuthUser, StoredSession } from "./session";

const backendRequest = backendFetch(getConfig);

export interface Captcha {
  id: string;
  image: string;
  expires_in: number;
}

export interface RegisterInput {
  email: string;
  password: string;
  captcha_id: string;
  captcha_code: string;
  nickname: string;
  avatar: string;
}

async function readJson<T>(response: Response): Promise<T> {
  return (await ensureOk(response)).json() as Promise<T>;
}

export async function fetchAvatars(
  request: FetchLike = backendRequest,
  signal?: AbortSignal,
): Promise<string[]> {
  const body = await readJson<{ avatars?: unknown }>(await request("/auth/avatars", { signal }));
  return Array.isArray(body.avatars)
    ? body.avatars.filter((item): item is string => typeof item === "string")
    : [];
}

export async function fetchCaptcha(
  request: FetchLike = backendRequest,
  signal?: AbortSignal,
): Promise<Captcha> {
  const body = await readJson<Partial<Captcha>>(await request("/auth/captcha", { signal }));
  if (typeof body.id !== "string" || typeof body.image !== "string") {
    throw new Error("后端返回的验证码格式不正确");
  }
  return { id: body.id, image: body.image, expires_in: body.expires_in ?? 300 };
}

export async function registerAccount(
  input: RegisterInput,
  request: FetchLike = backendRequest,
  signal?: AbortSignal,
): Promise<StoredSession> {
  return readJson<StoredSession>(
    await request("/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal,
    }),
  );
}

export async function loginAccount(
  email: string,
  password: string,
  request: FetchLike = backendRequest,
  signal?: AbortSignal,
): Promise<StoredSession> {
  return readJson<StoredSession>(
    await request("/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
      signal,
    }),
  );
}

export async function logoutAccount(
  request: FetchLike = backendRequest,
): Promise<void> {
  try {
    await request("/auth/logout", { method: "POST" });
  } catch {
    // 退出以本机清掉会话为准；网络失败不拦着退出。
  }
}

export async function changePassword(
  currentPassword: string,
  newPassword: string,
  request: FetchLike = backendRequest,
): Promise<void> {
  await ensureOk(
    await request("/auth/change-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        current_password: currentPassword,
        new_password: newPassword,
      }),
    }),
  );
}

/** 401 表示会话已失效；网络错误交给调用方决定是否保留本地会话。 */
export async function fetchMe(
  request: FetchLike = backendRequest,
  signal?: AbortSignal,
): Promise<AuthUser | null> {
  const response = await request("/auth/me", { signal });
  if (response.status === 401) return null;
  const body = await readJson<Partial<AuthUser>>(response);
  if (typeof body.email !== "string" || typeof body.nickname !== "string" || typeof body.avatar !== "string") {
    throw new Error("后端返回的用户资料格式不正确");
  }
  return {
    email: body.email,
    nickname: body.nickname,
    avatar: body.avatar,
    ...(typeof body.created_at === "string" ? { created_at: body.created_at } : {}),
  };
}
