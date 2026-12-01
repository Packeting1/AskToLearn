import type { UIMessage } from "ai";

import { imagesOf, textOf } from "./messages";

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: number;
}

export interface StoredConversation extends ConversationSummary {
  messages: UIMessage[];
}

export interface HistoryLimits {
  /** 最多保留多少个会话。 */
  maxConversations: number;
  /** 所有会话 JSON 的字符总量上限，图片的 data URL 也算在内。 */
  maxTotalChars: number;
}

export const DEFAULT_LIMITS: HistoryLimits = {
  maxConversations: 50,
  maxTotalChars: 12_000_000,
};

export const TITLE_MAX_CHARS = 30;

const DB_NAME = "asktolearn";
const DB_VERSION = 1;
const META_STORE = "conversations";
const CONTENT_STORE = "contents";

interface MetaRecord extends ConversationSummary {
  chars: number;
}

interface ContentRecord {
  id: string;
  messages: UIMessage[];
}

export function newConversationId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 用第一条提问当标题；只有图片时给个说明。 */
export function deriveTitle(messages: UIMessage[]): string {
  const firstQuestion = messages.find((message) => message.role === "user");
  if (!firstQuestion) return "新对话";
  const text = textOf(firstQuestion).replace(/\s+/g, " ").trim();
  if (text) {
    return text.length > TITLE_MAX_CHARS ? `${text.slice(0, TITLE_MAX_CHARS)}…` : text;
  }
  return imagesOf(firstQuestion).length > 0 ? "图片提问" : "新对话";
}

function promisifyRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("读取本地记录失败"));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("保存本地记录失败"));
    transaction.onabort = () => reject(transaction.error ?? new Error("本地记录操作被取消"));
  });
}

function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: "id" }).createIndex("updatedAt", "updatedAt");
      }
      if (!db.objectStoreNames.contains(CONTENT_STORE)) {
        db.createObjectStore(CONTENT_STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("无法打开本地存储"));
  });
}

export interface HistoryStore {
  /** 按最近使用排序的会话列表，不含消息内容。 */
  list(): Promise<ConversationSummary[]>;
  load(id: string): Promise<StoredConversation | undefined>;
  save(conversation: StoredConversation): Promise<void>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
}

/**
 * 会话保存在本机 IndexedDB 里：每台设备各自一份，换设备不会同步。
 * 标题和更新时间单独放一个 store，列表不需要读出图片。
 */
export function openHistory(
  factory: IDBFactory = indexedDB,
  name: string = DB_NAME,
  limits: HistoryLimits = DEFAULT_LIMITS,
): HistoryStore {
  const database = openDatabase(factory, name);

  async function removeRecords(db: IDBDatabase, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const transaction = db.transaction([META_STORE, CONTENT_STORE], "readwrite");
    const done = transactionDone(transaction);
    for (const id of ids) {
      transaction.objectStore(META_STORE).delete(id);
      transaction.objectStore(CONTENT_STORE).delete(id);
    }
    await done;
  }

  /** 数量或总量超限时删掉最旧的记录，但至少留下刚保存的那条。 */
  async function trim(db: IDBDatabase): Promise<void> {
    const transaction = db.transaction(META_STORE, "readonly");
    const done = transactionDone(transaction);
    const metas = (await promisifyRequest(
      transaction.objectStore(META_STORE).index("updatedAt").getAll(),
    )) as MetaRecord[];
    await done;

    let total = metas.reduce((sum, meta) => sum + meta.chars, 0);
    const stale: string[] = [];
    while (
      metas.length - stale.length > 1 &&
      (metas.length - stale.length > limits.maxConversations || total > limits.maxTotalChars)
    ) {
      const oldest = metas[stale.length];
      stale.push(oldest.id);
      total -= oldest.chars;
    }
    await removeRecords(db, stale);
  }

  return {
    async list() {
      const db = await database;
      const transaction = db.transaction(META_STORE, "readonly");
      const done = transactionDone(transaction);
      const request = transaction.objectStore(META_STORE).index("updatedAt").openCursor(null, "prev");
      const items: ConversationSummary[] = [];
      await new Promise<void>((resolve, reject) => {
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) {
            resolve();
            return;
          }
          const { id, title, updatedAt } = cursor.value as MetaRecord;
          items.push({ id, title, updatedAt });
          cursor.continue();
        };
        request.onerror = () => reject(request.error ?? new Error("读取会话列表失败"));
      });
      await done;
      return items;
    },

    async load(id) {
      const db = await database;
      const transaction = db.transaction([META_STORE, CONTENT_STORE], "readonly");
      const done = transactionDone(transaction);
      const meta = (await promisifyRequest(
        transaction.objectStore(META_STORE).get(id),
      )) as MetaRecord | undefined;
      if (!meta) {
        await done;
        return undefined;
      }
      const content = (await promisifyRequest(
        transaction.objectStore(CONTENT_STORE).get(id),
      )) as ContentRecord | undefined;
      await done;
      if (!content) return undefined;
      return { id: meta.id, title: meta.title, updatedAt: meta.updatedAt, messages: content.messages };
    },

    async save(conversation) {
      const db = await database;
      const chars = JSON.stringify(conversation.messages).length;
      const transaction = db.transaction([META_STORE, CONTENT_STORE], "readwrite");
      const done = transactionDone(transaction);
      transaction.objectStore(META_STORE).put({
        id: conversation.id,
        title: conversation.title,
        updatedAt: conversation.updatedAt,
        chars,
      } satisfies MetaRecord);
      transaction.objectStore(CONTENT_STORE).put({
        id: conversation.id,
        messages: conversation.messages,
      } satisfies ContentRecord);
      await done;
      await trim(db);
    },

    async remove(id) {
      await removeRecords(await database, [id]);
    },

    async clear() {
      const db = await database;
      const transaction = db.transaction([META_STORE, CONTENT_STORE], "readwrite");
      const done = transactionDone(transaction);
      transaction.objectStore(META_STORE).clear();
      transaction.objectStore(CONTENT_STORE).clear();
      await done;
    },
  };
}
