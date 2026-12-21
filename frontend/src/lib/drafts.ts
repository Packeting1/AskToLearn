/** 输入框里还没发出去的文字，按会话 id 存在 localStorage 的一个键里：切会话、切后台被回收都还在。 */

import { scopedStorageKey } from "./userScope";

export const DRAFTS_STORAGE_KEY = "asktolearn.drafts";
export const MAX_DRAFTS = 50;
export const DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** 草稿文字的上限；再长的多半是粘贴了整篇材料，不值得占 localStorage 的配额。 */
const MAX_DRAFT_CHARS = 20_000;
const WRITE_DELAY_MS = 500;

interface Entry {
  /** 只有尚未发送过消息的主会话才需要独立入口。 */
  standalone?: boolean;
  quote?: string;
  text: string;
  /** 最后一次改动的时间；只是打开又关掉不会刷新它，所以 30 天从最后一次编辑算。 */
  at: number;
}

type Drafts = Record<string, Entry>;
type DraftStorage = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): DraftStorage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function isEntry(value: unknown): value is Entry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Partial<Entry>;
  return typeof entry.text === "string" && typeof entry.at === "number" &&
    (entry.quote === undefined || typeof entry.quote === "string");
}

/** 丢掉过期的，再只留最近改过的 MAX_DRAFTS 条。 */
export function pruneDrafts(drafts: Drafts, now: number): Drafts {
  const fresh = Object.entries(drafts)
    .filter(([, entry]) => entry.text !== "" && now - entry.at < DRAFT_TTL_MS)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, MAX_DRAFTS);
  return Object.fromEntries(fresh);
}

function readAll(storage: DraftStorage | undefined): Drafts {
  try {
    const raw = storage?.getItem(scopedStorageKey(DRAFTS_STORAGE_KEY));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, value]) => isEntry(value)));
  } catch {
    return {};
  }
}

function writeAll(storage: DraftStorage | undefined, drafts: Drafts): void {
  try {
    storage?.setItem(scopedStorageKey(DRAFTS_STORAGE_KEY), JSON.stringify(drafts));
  } catch {
    // 存不下（隐私模式、配额满）就算了，草稿只是方便。
  }
}

export function loadDraft(
  key: string,
  now: number = Date.now(),
  storage: DraftStorage | undefined = defaultStorage(),
): string {
  const entry = readAll(storage)[key];
  return entry && now - entry.at < DRAFT_TTL_MS ? entry.text : "";
}

/** 空文字等于删掉这条草稿；文字没变就不动，免得只是打开会话就把过期时间往后推。 */
export function saveDraft(
  key: string,
  text: string,
  now: number = Date.now(),
  storage: DraftStorage | undefined = defaultStorage(),
  standalone = false,
  quote?: string,
): void {
  const drafts = readAll(storage);
  const next = text.slice(0, MAX_DRAFT_CHARS);
  if (next.trim() === "") {
    if (!(key in drafts)) return;
    delete drafts[key];
  } else {
    const previous = drafts[key];
    if (previous?.text === next && previous.quote === quote && !!previous.standalone === standalone) return;
    drafts[key] = { text: next, at: now, ...(standalone ? { standalone, quote } : {}) };
  }
  writeAll(storage, pruneDrafts(drafts, now));
}

export function listDrafts(storage: DraftStorage | undefined = defaultStorage()) {
  return Object.entries(pruneDrafts(readAll(storage), Date.now())).map(([id, entry]) => ({ ...entry, id }));
}

// 清理会话时也取消仍在防抖窗口内的写入，否则卸载输入框会重新存回草稿。
const pendingWrites = new Set<{ key: string; cancel: () => void }>();

export function discardDrafts(ids?: string[], storage: DraftStorage | undefined = defaultStorage()) {
  for (const write of pendingWrites) {
    if (!ids || ids.includes(write.key)) write.cancel();
  }
  const drafts = readAll(storage);
  if (ids) for (const id of ids) delete drafts[id];
  writeAll(storage, ids ? drafts : {});
}

/** 打字时每次按键都写一遍太频繁：合并成停手之后写一次，离开页面时由调用方 flush。 */
export function createDraftWriter(
  delay: number = WRITE_DELAY_MS,
  storage: DraftStorage | undefined = defaultStorage(),
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: { key: string; text: string; standalone: boolean; quote?: string; cancel: () => void } | undefined;

  function cancel() {
    clearTimeout(timer);
    if (pending) pendingWrites.delete(pending);
    pending = undefined;
  }

  function flush() {
    if (!pending) return;
    const { key, text, standalone, quote } = pending;
    cancel();
    saveDraft(key, text, Date.now(), storage, standalone, quote);
  }

  return {
    write(key: string, text: string, standalone = false, quote?: string) {
      cancel();
      pending = { key, text, standalone, quote, cancel };
      pendingWrites.add(pending);
      if (!text) flush();
      else timer = setTimeout(flush, delay);
    },
    flush,
  };
}
