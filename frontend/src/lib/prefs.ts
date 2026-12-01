export interface Preferences {
  /** 回答生成完后自动朗读（需要后端启用了朗读）。 */
  autoRead: boolean;
}

export const DEFAULT_PREFERENCES: Preferences = { autoRead: false };

const STORAGE_KEY = "asktolearn.preferences";

type ReadableStorage = Pick<Storage, "getItem">;
type WritableStorage = Pick<Storage, "setItem">;

export function loadPreferences(storage: ReadableStorage): Preferences {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return DEFAULT_PREFERENCES;
    const { autoRead } = parsed as Record<string, unknown>;
    return { autoRead: autoRead === true };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function savePreferences(storage: WritableStorage, preferences: Preferences): Preferences {
  const normalized = { autoRead: preferences.autoRead };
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
