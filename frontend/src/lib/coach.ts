/** 老师的本地记忆：上次什么时候来过、上次停在哪、哪些提示已经关掉。只存摘要，不存对话。 */

export const COACH_STORAGE_KEY = "asktolearn.coach";

const DAY_MS = 24 * 60 * 60 * 1000;
/** 主动提示关掉后静音一天。 */
const DISMISS_TTL_MS = DAY_MS;
/** 关掉的提示不需要永久保留，过期就清掉。 */
const DISMISS_KEEP_MS = 7 * DAY_MS;

type ReadableStorage = Pick<Storage, "getItem">;
type WritableStorage = Pick<Storage, "setItem">;

export interface CoachState {
  /** 上次离开的时间戳；0 表示还没记过。 */
  lastSeenAt: number;
  lastConversationId?: string;
  lastConversationTitle?: string;
  /** 提示 key -> 关掉的时间戳。 */
  dismissed: Record<string, number>;
}

export const EMPTY_COACH: CoachState = { lastSeenAt: 0, dismissed: {} };

function timestamp(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function dismissedMap(value: unknown): Record<string, number> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const entries = Object.entries(value).filter(
    (entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]),
  );
  return Object.fromEntries(entries);
}

export function loadCoach(storage: ReadableStorage): CoachState {
  try {
    const raw = storage.getItem(COACH_STORAGE_KEY);
    if (!raw) return EMPTY_COACH;
    const body = JSON.parse(raw) as Record<string, unknown>;
    return {
      lastSeenAt: timestamp(body.lastSeenAt),
      lastConversationId:
        typeof body.lastConversationId === "string" ? body.lastConversationId : undefined,
      lastConversationTitle:
        typeof body.lastConversationTitle === "string" ? body.lastConversationTitle : undefined,
      dismissed: dismissedMap(body.dismissed),
    };
  } catch {
    return EMPTY_COACH;
  }
}

export function saveCoach(storage: WritableStorage, state: CoachState): void {
  try {
    storage.setItem(COACH_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 隐私模式 / 存储满了：老师少记一点，不影响使用。
  }
}

export function markSeen(state: CoachState, now = Date.now()): CoachState {
  return { ...state, lastSeenAt: now };
}

export function rememberConversation(
  state: CoachState,
  id: string,
  title: string | undefined,
): CoachState {
  return {
    ...state,
    lastConversationId: id,
    ...(title ? { lastConversationTitle: title } : {}),
  };
}

/** 距上次离开过了几天；没记录返回 null。 */
export function returningDays(state: CoachState, now = Date.now()): number | null {
  if (!state.lastSeenAt) return null;
  return Math.max(0, Math.floor((now - state.lastSeenAt) / DAY_MS));
}

export function isDismissed(state: CoachState, key: string, now = Date.now()): boolean {
  const at = state.dismissed[key];
  return at !== undefined && now - at < DISMISS_TTL_MS;
}

export function dismiss(state: CoachState, key: string, now = Date.now()): CoachState {
  const dismissed: Record<string, number> = { [key]: now };
  for (const [entry, at] of Object.entries(state.dismissed)) {
    if (now - at < DISMISS_KEEP_MS) dismissed[entry] = at;
  }
  return { ...state, dismissed };
}
