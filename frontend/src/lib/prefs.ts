export type ThemeMode = "system" | "light" | "dark";
export type FontSize = "small" | "medium" | "large";
/** `enter`：Enter 发送、Shift+Enter 换行；`ctrl`：Ctrl/Cmd+Enter 发送、Enter 换行。 */
export type SendShortcut = "enter" | "ctrl";
/** 一次提问想要多深的思考；`default` 表示用后端配置的默认值。 */
export type ThinkingLevel = "default" | "off" | "low" | "high" | "max";

/** 画板摆法：侧边浮层，或铺满窗口。 */
export type BoardMode = "side" | "full";

/** 窄窗口没有侧边，直接按全屏摆；这时不改写偏好。 */
export function effectiveBoardMode(preferred: BoardMode, wide: boolean): BoardMode {
  return !wide || preferred === "full" ? "full" : "side";
}

/** 真题窗口摆法：右侧抽屉，或铺满窗口。 */
export type BankMode = "side" | "full";

/** 窄窗口里抽屉本来就铺满，直接按全屏摆；这时不改写偏好。 */
export function effectiveBankMode(preferred: BankMode, wide: boolean): BankMode {
  return !wide || preferred === "full" ? "full" : "side";
}

export const THINKING_OPTIONS: { value: ThinkingLevel; label: string }[] = [
  { value: "default", label: "默认" },
  { value: "off", label: "关闭" },
  { value: "low", label: "低" },
  { value: "high", label: "高" },
  { value: "max", label: "最高" },
];

export function thinkingLabel(level: ThinkingLevel): string {
  return THINKING_OPTIONS.find((option) => option.value === level)?.label ?? "默认";
}

/** 一次讲解的细度；`standard` 不告诉后端，用它默认的风格。 */
export type DetailLevel = "brief" | "standard" | "deep";

export const DETAIL_OPTIONS: { value: DetailLevel; label: string }[] = [
  { value: "brief", label: "速览" },
  { value: "standard", label: "标准" },
  { value: "deep", label: "详解" },
];

export function detailLabel(level: DetailLevel): string {
  return DETAIL_OPTIONS.find((option) => option.value === level)?.label ?? "标准";
}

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
  /** 提问时想要的思考强度，随每条消息发给后端。 */
  thinking: ThinkingLevel;
  /** 讲解细度，随每条消息经 client_context 发给后端。 */
  detail: DetailLevel;
  /** 画板有新内容时，发送消息自动附上画板。 */
  attachBoard: boolean;
  /** 空闲时让模型悄悄看一眼画板（会把画板图片发给模型）。 */
  watchBoard: boolean;
  /** 画板上次是侧边还是全屏。 */
  boardMode: BoardMode;
  /** 真题窗口上次是侧边还是全屏。 */
  bankMode: BankMode;
  /** 画板旁观：最后一笔之后安静多少秒才自动看。 */
  glanceQuietSeconds: number;
  /** 画板旁观：两次自动看之间至少隔多少秒，省 token。 */
  glanceMinGapSeconds: number;
  /** 首启问卷点过「以后再说」：不再自动弹，只能从设置或个人资料进。 */
  surveyDismissed: boolean;
  /** 回答结束后在输入框上方猜几条接下来想问的。 */
  suggest: boolean;
}

export const SPEECH_RATE_MIN = 0.5;
export const SPEECH_RATE_MAX = 2;

export const GLANCE_QUIET_DEFAULT = 15;
export const GLANCE_QUIET_MIN = 5;
export const GLANCE_QUIET_MAX = 120;
export const GLANCE_GAP_DEFAULT = 60;
export const GLANCE_GAP_MIN = 30;
export const GLANCE_GAP_MAX = 600;

export const DEFAULT_PREFERENCES: Preferences = {
  autoRead: false,
  theme: "system",
  fontSize: "medium",
  sendShortcut: "enter",
  speechRate: 1,
  showThinking: true,
  thinking: "default",
  detail: "standard",
  attachBoard: false,
  watchBoard: false,
  boardMode: "side",
  bankMode: "side",
  glanceQuietSeconds: GLANCE_QUIET_DEFAULT,
  glanceMinGapSeconds: GLANCE_GAP_DEFAULT,
  surveyDismissed: false,
  suggest: true,
};

const STORAGE_KEY = "asktolearn.preferences";

type ReadableStorage = Pick<Storage, "getItem">;
type WritableStorage = Pick<Storage, "setItem">;

function asThinkingLevel(value: unknown): ThinkingLevel {
  return THINKING_OPTIONS.find((option) => option.value === value)?.value ?? "default";
}

function asDetailLevel(value: unknown): DetailLevel {
  return DETAIL_OPTIONS.find((option) => option.value === value)?.value ?? "standard";
}

function clampRate(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_PREFERENCES.speechRate;
  return Math.min(SPEECH_RATE_MAX, Math.max(SPEECH_RATE_MIN, Math.round(value * 20) / 20));
}

/** 设置里的秒数：只收整数，越界夹回范围，坏值用默认。 */
function clampSeconds(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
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
      thinking: asThinkingLevel(value.thinking),
      detail: asDetailLevel(value.detail),
      attachBoard: value.attachBoard === true,
      watchBoard: value.watchBoard === true,
      boardMode: value.boardMode === "full" ? "full" : "side",
      bankMode: value.bankMode === "full" ? "full" : "side",
      glanceQuietSeconds: clampSeconds(
        value.glanceQuietSeconds,
        GLANCE_QUIET_MIN,
        GLANCE_QUIET_MAX,
        GLANCE_QUIET_DEFAULT,
      ),
      glanceMinGapSeconds: clampSeconds(
        value.glanceMinGapSeconds,
        GLANCE_GAP_MIN,
        GLANCE_GAP_MAX,
        GLANCE_GAP_DEFAULT,
      ),
      surveyDismissed: value.surveyDismissed === true,
      suggest: value.suggest !== false,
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
    thinking: asThinkingLevel(preferences.thinking),
    detail: asDetailLevel(preferences.detail),
    attachBoard: preferences.attachBoard === true,
    watchBoard: preferences.watchBoard === true,
    boardMode: preferences.boardMode === "full" ? "full" : "side",
    bankMode: preferences.bankMode === "full" ? "full" : "side",
    glanceQuietSeconds: clampSeconds(
      preferences.glanceQuietSeconds,
      GLANCE_QUIET_MIN,
      GLANCE_QUIET_MAX,
      GLANCE_QUIET_DEFAULT,
    ),
    glanceMinGapSeconds: clampSeconds(
      preferences.glanceMinGapSeconds,
      GLANCE_GAP_MIN,
      GLANCE_GAP_MAX,
      GLANCE_GAP_DEFAULT,
    ),
    surveyDismissed: preferences.surveyDismissed === true,
    suggest: preferences.suggest !== false,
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
