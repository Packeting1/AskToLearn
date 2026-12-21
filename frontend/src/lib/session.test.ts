import { afterEach, describe, expect, it } from "vitest";

import {
  clearSession,
  getSession,
  loadSession,
  saveSession,
  type StoredSession,
} from "./session";
import { scopedDatabaseName, scopedStorageKey, setUserScope, userScope } from "./userScope";

function memoryStorage(initial?: string) {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set("asktolearn.session", initial);
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    raw: data,
  };
}

const SESSION: StoredSession = {
  token: "token-1",
  user: { email: "Alice@Example.com", nickname: "小艾", avatar: "HumanFace.png" },
};

afterEach(() => {
  clearSession();
  setUserScope("");
});

describe("session", () => {
  it("保存时归一化邮箱并设置账号数据作用域", () => {
    const storage = memoryStorage();
    const saved = saveSession(storage, SESSION);
    expect(saved.user.email).toBe("alice@example.com");
    expect(userScope()).toBe("alice@example.com");
    expect(scopedStorageKey("asktolearn.drafts")).toContain("alice%40example.com");
    expect(scopedDatabaseName("asktolearn")).toContain("alice%40example.com");
    expect(getSession()).toEqual(saved);
  });

  it("损坏或缺少字段的本地会话当作未登录", () => {
    expect(loadSession(memoryStorage("not-json"))).toBeNull();
    expect(loadSession(memoryStorage(JSON.stringify({ token: "t" })))).toBeNull();
    expect(loadSession(memoryStorage(JSON.stringify({ token: "", user: SESSION.user })))).toBeNull();
  });

  it("清除会话同时恢复默认存储键名", () => {
    const storage = memoryStorage();
    saveSession(storage, SESSION);
    clearSession(storage);
    expect(getSession()).toBeNull();
    expect(scopedStorageKey("asktolearn.drafts")).toBe("asktolearn.drafts");
    expect(scopedDatabaseName("asktolearn")).toBe("asktolearn");
  });
});
