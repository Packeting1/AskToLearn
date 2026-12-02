import { describe, expect, it } from "vitest";

import {
  DEFAULT_PREFERENCES,
  effectiveBankMode,
  effectiveBoardMode,
  loadPreferences,
  savePreferences,
} from "./prefs";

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
  it("没保存过时用默认值", () => {
    expect(loadPreferences(memoryStorage())).toEqual(DEFAULT_PREFERENCES);
    expect(DEFAULT_PREFERENCES.autoRead).toBe(false);
    expect(DEFAULT_PREFERENCES.theme).toBe("system");
    expect(DEFAULT_PREFERENCES.speechRate).toBe(1);
    expect(DEFAULT_PREFERENCES.showThinking).toBe(true);
    expect(DEFAULT_PREFERENCES.attachBoard).toBe(false);
    expect(DEFAULT_PREFERENCES.watchBoard).toBe(false);
    expect(DEFAULT_PREFERENCES.surveyDismissed).toBe(false);
  });

  it("问卷的「以后再说」标记只认 true", () => {
    expect(loadPreferences(memoryStorage('{"surveyDismissed":true}')).surveyDismissed).toBe(true);
    expect(loadPreferences(memoryStorage('{"surveyDismissed":"yes"}')).surveyDismissed).toBe(false);
  });

  it("保存后能读回来", () => {
    const storage = memoryStorage();
    const saved = savePreferences(storage, {
      autoRead: true,
      theme: "dark",
      fontSize: "large",
      sendShortcut: "ctrl",
      speechRate: 1.25,
      showThinking: false,
      thinking: "max",
      detail: "deep",
      attachBoard: true,
      watchBoard: true,
      boardMode: "full",
      bankMode: "full",
      glanceQuietSeconds: 30,
      glanceMinGapSeconds: 120,
      surveyDismissed: true,
      suggest: false,
    });
    expect(loadPreferences(storage)).toEqual(saved);
    expect(saved).toMatchObject({
      attachBoard: true,
      watchBoard: true,
      boardMode: "full",
      glanceQuietSeconds: 30,
      glanceMinGapSeconds: 120,
      surveyDismissed: true,
    });
    expect(saved.speechRate).toBe(1.25);
    expect(loadPreferences(storage).thinking).toBe("max");
    expect(loadPreferences(storage).detail).toBe("deep");
  });

  it("讲解细度只接受认识的档位，默认标准", () => {
    expect(DEFAULT_PREFERENCES.detail).toBe("standard");
    expect(loadPreferences(memoryStorage('{"detail":"brief"}')).detail).toBe("brief");
    expect(loadPreferences(memoryStorage('{"detail":"長"}')).detail).toBe("standard");
    expect(loadPreferences(memoryStorage('{"detail":1}')).detail).toBe("standard");
    expect(savePreferences(memoryStorage(), { ...DEFAULT_PREFERENCES, detail: "x" as never }).detail).toBe(
      "standard",
    );
  });

  it("思考强度只接受认识的档位，其余按默认处理", () => {
    const storage = memoryStorage();
    for (const level of ["off", "low", "high", "max"] as const) {
      expect(savePreferences(storage, { ...DEFAULT_PREFERENCES, thinking: level }).thinking).toBe(
        level,
      );
    }
    expect(savePreferences(storage, { ...DEFAULT_PREFERENCES, thinking: "default" }).thinking).toBe(
      "default",
    );
    expect(loadPreferences(memoryStorage('{"thinking":"extreme"}')).thinking).toBe("default");
    expect(loadPreferences(memoryStorage('{"thinking":3}')).thinking).toBe("default");
    expect(DEFAULT_PREFERENCES.thinking).toBe("default");
  });

  it("窄窗口按全屏摆，但不改偏好", () => {
    expect(effectiveBoardMode("side", false)).toBe("full");
    expect(effectiveBoardMode("side", true)).toBe("side");
    expect(effectiveBoardMode("full", true)).toBe("full");
  });

  it("画板模式默认侧边，只认认识和的值", () => {
    expect(DEFAULT_PREFERENCES.boardMode).toBe("side");
    expect(loadPreferences(memoryStorage('{"boardMode":"full"}')).boardMode).toBe("full");
    expect(loadPreferences(memoryStorage('{"boardMode":"wide"}')).boardMode).toBe("side");
    expect(
      savePreferences(memoryStorage(), { ...DEFAULT_PREFERENCES, boardMode: "x" as never }).boardMode,
    ).toBe("side");
  });

  it("真题窗口默认侧边，窄窗口按全屏摆但不改偏好，只认认识的值", () => {
    expect(DEFAULT_PREFERENCES.bankMode).toBe("side");
    expect(effectiveBankMode("side", false)).toBe("full");
    expect(effectiveBankMode("side", true)).toBe("side");
    expect(effectiveBankMode("full", true)).toBe("full");
    expect(loadPreferences(memoryStorage('{"bankMode":"full"}')).bankMode).toBe("full");
    expect(loadPreferences(memoryStorage('{"bankMode":"huge"}')).bankMode).toBe("side");
    expect(
      savePreferences(memoryStorage(), { ...DEFAULT_PREFERENCES, bankMode: "x" as never }).bankMode,
    ).toBe("side");
  });

  it("旁观的安静时间和最小间隔有默认值和范围", () => {
    expect(DEFAULT_PREFERENCES.glanceQuietSeconds).toBe(15);
    expect(DEFAULT_PREFERENCES.glanceMinGapSeconds).toBe(60);
    expect(loadPreferences(memoryStorage('{"glanceQuietSeconds":1}')).glanceQuietSeconds).toBe(5);
    expect(loadPreferences(memoryStorage('{"glanceQuietSeconds":999}')).glanceQuietSeconds).toBe(
      120,
    );
    expect(loadPreferences(memoryStorage('{"glanceQuietSeconds":"soon"}')).glanceQuietSeconds).toBe(
      15,
    );
    expect(loadPreferences(memoryStorage('{"glanceMinGapSeconds":1}')).glanceMinGapSeconds).toBe(
      30,
    );
    expect(loadPreferences(memoryStorage('{"glanceMinGapSeconds":9999}')).glanceMinGapSeconds).toBe(
      600,
    );
    expect(
      savePreferences(memoryStorage(), { ...DEFAULT_PREFERENCES, glanceMinGapSeconds: 0 })
        .glanceMinGapSeconds,
    ).toBe(30);
  });

  it("旧版本只存了自动朗读时，其余项补默认值", () => {
    expect(loadPreferences(memoryStorage('{"autoRead":true}'))).toEqual({
      ...DEFAULT_PREFERENCES,
      autoRead: true,
    });
  });

  it("内容损坏或类型不对时回到默认值", () => {
    expect(loadPreferences(memoryStorage("{坏的"))).toEqual(DEFAULT_PREFERENCES);
    expect(loadPreferences(memoryStorage("null"))).toEqual(DEFAULT_PREFERENCES);
    expect(loadPreferences(memoryStorage('{"autoRead":"yes"}'))).toEqual(DEFAULT_PREFERENCES);
    expect(loadPreferences(memoryStorage('{"theme":"sepia","fontSize":9}'))).toEqual(
      DEFAULT_PREFERENCES,
    );
  });

  it("语速限制在 0.5 到 2 之间", () => {
    const storage = memoryStorage();
    expect(savePreferences(storage, { ...DEFAULT_PREFERENCES, speechRate: 5 }).speechRate).toBe(2);
    expect(savePreferences(storage, { ...DEFAULT_PREFERENCES, speechRate: 0.1 }).speechRate).toBe(
      0.5,
    );
    expect(loadPreferences(memoryStorage('{"speechRate":99}'))?.speechRate).toBe(2);
    expect(loadPreferences(memoryStorage('{"speechRate":"fast"}'))?.speechRate).toBe(1);
  });

  it("存储写入失败时不抛错", () => {
    const broken = {
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(savePreferences(broken, { ...DEFAULT_PREFERENCES, autoRead: true }).autoRead).toBe(true);
  });
});
