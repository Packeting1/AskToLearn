import { describe, expect, it } from "vitest";

import { DEFAULT_PREFERENCES, loadPreferences, savePreferences } from "./prefs";

function memoryStorage(initial?: string) {
  let value = initial ?? null;
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next;
    },
  };
}

describe("preferences", () => {
  it("没保存过时用默认值，默认不自动朗读", () => {
    expect(loadPreferences(memoryStorage())).toEqual(DEFAULT_PREFERENCES);
    expect(DEFAULT_PREFERENCES.autoRead).toBe(false);
  });

  it("保存后能读回来", () => {
    const storage = memoryStorage();
    savePreferences(storage, { autoRead: true });
    expect(loadPreferences(storage)).toEqual({ autoRead: true });
  });

  it("内容损坏或类型不对时回到默认值", () => {
    expect(loadPreferences(memoryStorage("{坏的"))).toEqual(DEFAULT_PREFERENCES);
    expect(loadPreferences(memoryStorage("null"))).toEqual(DEFAULT_PREFERENCES);
    expect(loadPreferences(memoryStorage('{"autoRead":"yes"}'))).toEqual(DEFAULT_PREFERENCES);
  });

  it("存储写入失败时不抛错", () => {
    const broken = {
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(savePreferences(broken, { autoRead: true })).toEqual({ autoRead: true });
  });
});
