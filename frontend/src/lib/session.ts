/** 登录会话：token 和用户资料只存前端本机；密码不存，token 每次请求放 Authorization。 */

import { setUserScope } from "./userScope";

export interface AuthUser {
  email: string;
  nickname: string;
  avatar: string;
  created_at?: string;
}

export interface StoredSession {
  token: string;
  user: AuthUser;
}

const STORAGE_KEY = "asktolearn.session";

export const SESSION_EXPIRED_EVENT = "asktolearn:session-expired";

type ReadableStorage = Pick<Storage, "getItem">;
type WritableStorage = Pick<Storage, "setItem" | "removeItem">;

let current: StoredSession | null | undefined;

function asUser(value: unknown): AuthUser | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const body = value as Record<string, unknown>;
  if (
    typeof body.email !== "string" ||
    typeof body.nickname !== "string" ||
    typeof body.avatar !== "string"
  ) {
    return undefined;
  }
  return {
    email: body.email,
    nickname: body.nickname,
    avatar: body.avatar,
    ...(typeof body.created_at === "string" ? { created_at: body.created_at } : {}),
  };
}

export function loadSession(storage: ReadableStorage): StoredSession | null {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const body = parsed as Record<string, unknown>;
    if (typeof body.token !== "string" || !body.token) return null;
    const user = asUser(body.user);
    return user ? { token: body.token, user } : null;
  } catch {
    return null;
  }
}

/** 当前登录会话（内存缓存）；第一次读时从 localStorage 恢复并同步账号数据作用域。 */
export function getSession(): StoredSession | null {
  if (current === undefined) {
    try {
      current = loadSession(localStorage);
    } catch {
      current = null;
    }
    setUserScope(current?.user.email);
  }
  return current;
}

export function saveSession(storage: WritableStorage, session: StoredSession): StoredSession {
  const normalized: StoredSession = {
    token: session.token,
    user: {
      email: session.user.email.trim().toLowerCase(),
      nickname: session.user.nickname,
      avatar: session.user.avatar,
      ...(session.user.created_at ? { created_at: session.user.created_at } : {}),
    },
  };
  current = normalized;
  setUserScope(normalized.user.email);
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // 存不下（隐私模式、配额满）时本次打开仍保持登录态，不阻塞使用。
  }
  return normalized;
}

export function clearSession(storage?: WritableStorage): void {
  current = null;
  setUserScope("");
  try {
    (storage ?? localStorage).removeItem(STORAGE_KEY);
  } catch {
    // 存储不可用时只清内存中的会话。
  }
}

export function expireSession(): void {
  clearSession();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }
}
