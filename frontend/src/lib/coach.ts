/** 老师的本地记忆：上次什么时候来过、上次停在哪、哪些提示已经关掉。只存摘要，不存对话。 */

import { scopedStorageKey } from "./userScope";

export const COACH_STORAGE_KEY = "asktolearn.coach";

const DAY_MS = 24 * 60 * 60 * 1000;
/** 主动提示关掉后静音一天。 */
const DISMISS_TTL_MS = DAY_MS;
/** 关掉的提示不需要永久保留，过期就清掉。 */
const DISMISS_KEEP_MS = 7 * DAY_MS;

/** 和接口层的字段上限对齐；本地也只留这么长，避免 localStorage 越写越大。 */
export const OPEN_LOOP_MAX = 120;
export const NEXT_STEP_MAX = 120;
export const SESSION_SUMMARY_MAX = 200;

const SCREEN_MAX = 24;
const TAB_MAX = 20;
const QUESTION_ID_MAX = 80;
const VIEW_TITLE_MAX = 80;

type ReadableStorage = Pick<Storage, "getItem">;
type WritableStorage = Pick<Storage, "setItem">;

/** 只存界面标识和标题；题目内容、回答正文不进来。 */
export interface CoachPlace {
  screen: string;
  tab?: string;
  questionId?: string;
  title?: string;
}

export interface CoachState {
  /** 上次离开的时间戳；0 表示还没记过。 */
  lastSeenAt: number;
  lastConversationId?: string;
  lastConversationTitle?: string;
  /** 上次停在哪：界面 / 页签 / 题号 / 标题。 */
  lastView?: CoachPlace;
  /** 上次没做完的一件事，≤120 字。 */
  openLoop?: string;
  /** 下次打开先做什么，≤120 字。 */
  nextStep?: string;
  /** 上次会话摘要，≤200 字；只存摘要，不存正文。 */
  lastSessionSummary?: string;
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

/** 去掉多余空白，按字符（码点）截断；非字符串或空串一律变成空串。 */
function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const chars = Array.from(value.replace(/\s+/g, " ").trim());
  return chars.length > max ? chars.slice(0, max).join("") : chars.join("");
}

function readPlace(value: unknown): CoachPlace | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const body = value as Record<string, unknown>;
  // screen 是必填的定位符；没有它就不值得记。
  const screen = cleanText(body.screen, SCREEN_MAX);
  if (!screen) return undefined;
  const place: CoachPlace = { screen };
  const tab = cleanText(body.tab, TAB_MAX);
  if (tab) place.tab = tab;
  const questionId = cleanText(body.questionId, QUESTION_ID_MAX);
  if (questionId) place.questionId = questionId;
  const title = cleanText(body.title, VIEW_TITLE_MAX);
  if (title) place.title = title;
  return place;
}

export function loadCoach(storage: ReadableStorage): CoachState {
  try {
    const raw = storage.getItem(scopedStorageKey(COACH_STORAGE_KEY));
    if (!raw) return EMPTY_COACH;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return EMPTY_COACH;
    const body = parsed as Record<string, unknown>;
    const view = readPlace(body.lastView);
    const openLoop = cleanText(body.openLoop, OPEN_LOOP_MAX);
    const nextStep = cleanText(body.nextStep, NEXT_STEP_MAX);
    const summary = cleanText(body.lastSessionSummary, SESSION_SUMMARY_MAX);
    return {
      lastSeenAt: timestamp(body.lastSeenAt),
      lastConversationId:
        typeof body.lastConversationId === "string" ? body.lastConversationId : undefined,
      lastConversationTitle:
        typeof body.lastConversationTitle === "string" ? body.lastConversationTitle : undefined,
      ...(view ? { lastView: view } : {}),
      ...(openLoop ? { openLoop } : {}),
      ...(nextStep ? { nextStep } : {}),
      ...(summary ? { lastSessionSummary: summary } : {}),
      dismissed: dismissedMap(body.dismissed),
    };
  } catch {
    return EMPTY_COACH;
  }
}

export function saveCoach(storage: WritableStorage, state: CoachState): void {
  try {
    storage.setItem(scopedStorageKey(COACH_STORAGE_KEY), JSON.stringify(state));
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

/** 记下当前停留的界面；screen 不合法时保持原状态，不拿坏数据覆盖好数据。 */
export function rememberPlace(state: CoachState, place: CoachPlace): CoachState {
  const view = readPlace(place);
  return view ? { ...state, lastView: view } : state;
}

/**
 * 记下「上次没做完的事」和「下次先做什么」。
 * 传空串 / 非法值表示这件事已经收尾，会清掉旧值。
 */
export function rememberLoop(
  state: CoachState,
  openLoop: string | null | undefined,
  nextStep: string | null | undefined,
): CoachState {
  const loop = cleanText(openLoop, OPEN_LOOP_MAX);
  const step = cleanText(nextStep, NEXT_STEP_MAX);
  const next: CoachState = { ...state };
  if (loop) next.openLoop = loop;
  else delete next.openLoop;
  if (step) next.nextStep = step;
  else delete next.nextStep;
  return next;
}

/** 只保存摘要；空串 / 非法值表示没有可留的摘要。 */
export function rememberSummary(state: CoachState, summary: string | null | undefined): CoachState {
  const text = cleanText(summary, SESSION_SUMMARY_MAX);
  const next: CoachState = { ...state };
  if (text) next.lastSessionSummary = text;
  else delete next.lastSessionSummary;
  return next;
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
