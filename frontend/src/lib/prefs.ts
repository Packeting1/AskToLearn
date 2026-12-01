export type ThemeMode = "system" | "light" | "dark";
export type FontSize = "small" | "medium" | "large";
/** `enter`：Enter 发送、Shift+Enter 换行；`ctrl`：Ctrl/Cmd+Enter 发送、Enter 换行。 */
export type SendShortcut = "enter" | "ctrl";

export interface Preferences {
  /** 回答边生成边自动朗读（需要后端启用了朗读）。 */
  autoRead: boolean;
  theme: ThemeMode;
  fontSize: FontSize;
  sendShortcut: SendShortcut;
  /** 本地变速播放的语速，1 为原速。 */
  speechRate: number;
  /** 显示模型的思考过程。 */
  showThinking: boolean;
}

export const SPEECH_RATE_MIN = 0.5;
export const SPEECH_RATE_MAX = 2;

export const DEFAULT_PREFERENCES: Preferences = {
  autoRead: false,
  theme: "system",
  fontSize: "medium",
  sendShortcut: "enter",
  speechRate: 1,
  showThinking: true,
};

const STORAGE_KEY = "asktolearn.preferences";

type ReadableStorage = Pick<Storage, "getItem">;
type WritableStorage = Pick<Storage, "setItem">;

function clampRate(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_PREFERENCES.speechRate;
  return Math.min(SPEECH_RATE_MAX, Math.max(SPEECH_RATE_MIN, Math.round(value * 20) / 20));
}

export function loadPreferences(storage: ReadableStorage): Preferences {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return DEFAULT_PREFERENCES;
    const value = parsed as Record<string, unknown>;
    const theme = value.theme;
    const fontSize = value.fontSize;
    const sendShortcut = value.sendShortcut;
    return {
      autoRead: value.autoRead === true,
      theme: theme === "light" || theme === "dark" ? theme : "system",
      fontSize: fontSize === "small" || fontSize === "large" ? fontSize : "medium",
      sendShortcut: sendShortcut === "ctrl" ? "ctrl" : "enter",
      speechRate:
        typeof value.speechRate === "number"
          ? clampRate(value.speechRate)
          : DEFAULT_PREFERENCES.speechRate,
      showThinking: value.showThinking !== false,
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function savePreferences(storage: WritableStorage, preferences: Preferences): Preferences {
  const normalized: Preferences = {
    autoRead: preferences.autoRead === true,
    theme: preferences.theme,
    fontSize: preferences.fontSize,
    sendShortcut: preferences.sendShortcut,
    speechRate: clampRate(preferences.speechRate),
    showThinking: preferences.showThinking !== false,
  };
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // 存储不可用（隐私模式等）时本次运行内仍然生效，只是下次启动恢复默认值。
  }
  return normalized;
}

let current: Preferences | undefined;

export function getPreferences(): Preferences {
  current ??= loadPreferences(localStorage);
  return current;
}

export function updatePreferences(preferences: Preferences): Preferences {
  current = savePreferences(localStorage, preferences);
  return current;
}
