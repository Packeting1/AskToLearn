import type { UIMessage } from "ai";

import { imagesOf, textOf, withoutReasoning } from "./messages";

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: number;
  /** 子引用会话（BTW）才有：挂在哪个主会话上。子会话不出现在侧栏列表里。 */
  parentId?: string;
  /** 子会话挂在主会话的哪条消息、哪段文字上，决定气泡插在哪里。 */
  anchor?: ChildAnchor;
  /** 子会话问过几次（用户消息条数），气泡上显示。 */
  turns?: number;
  /** 子会话消息里有几条是从主会话继承来的上下文，抽屉里不显示它们。 */
  contextCount?: number;
}

export interface ChildAnchor {
  /** 主会话里被引用的那条消息。 */
  messageId: string;
  /** 引用的那段文字，用来找到气泡该插在哪一段后面。 */
  quote: string;
}

export interface StoredConversation extends ConversationSummary {
  messages: UIMessage[];
}

/** 保存会话时给的东西：标题可以不给（首次保存时按第一条提问生成）。 */
export interface ConversationInput {
  id: string;
  updatedAt: number;
  messages: UIMessage[];
  title?: string;
  parentId?: string;
  anchor?: ChildAnchor;
  contextCount?: number;
}

const TITLE_MAX_CHARS = 30;

const DB_NAME = "asktolearn";
const DB_VERSION = 1;
const META_STORE = "conversations";
const CONTENT_STORE = "contents";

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

interface ListOptions {
  /** 跳过最近的若干条，用于分页加载。 */
  offset?: number;
  /** 本次最多返回多少条；不传表示不限制。 */
  limit?: number;
}

export interface HistoryStore {
  /** 按最近使用排序的会话列表（可按 offset/limit 分批取），不含消息内容和子会话。 */
  list(options?: ListOptions): Promise<ConversationSummary[]>;
  /** 某个主会话下挂着的子会话（BTW），按创建时间排。 */
  children(parentId: string): Promise<ConversationSummary[]>;
  load(id: string): Promise<StoredConversation | undefined>;
  /** 首次保存用第一条提问当标题；之后只更新内容和时间，用户改过的标题不会被覆盖。 */
  save(conversation: ConversationInput): Promise<void>;
  /** 只改标题，不动消息和排序。 */
  rename(id: string, title: string): Promise<void>;
  /** 删主会话时连它下面的子会话一起删。 */
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
}

/**
 * 会话保存在本机 IndexedDB 里：每台设备各自一份，换设备不会同步。
 * 标题和更新时间单独放一个 store，列表不需要读出图片；
 * 会话不会被自动清理，只由用户自己删除。
 */
export function openHistory(
  factory: IDBFactory = indexedDB,
  name: string = DB_NAME,
): HistoryStore {
  const database = openDatabase(factory, name);

  return {
    async list(options = {}) {
      const { offset = 0, limit } = options;
      const db = await database;
      const transaction = db.transaction(META_STORE, "readonly");
      const done = transactionDone(transaction);
      const request = transaction.objectStore(META_STORE).index("updatedAt").openCursor(null, "prev");
      const items: ConversationSummary[] = [];
      let skipped = 0;
      await new Promise<void>((resolve, reject) => {
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor || (limit !== undefined && items.length >= limit)) {
            resolve();
            return;
          }
          const meta = cursor.value as ConversationSummary;
          // 子会话只挂在主会话的消息里，不进侧栏列表；分页也不能数它。
          if (meta.parentId) {
            cursor.continue();
            return;
          }
          if (skipped < offset) {
            skipped += 1;
            cursor.continue();
            return;
          }
          items.push({ id: meta.id, title: meta.title, updatedAt: meta.updatedAt });
          cursor.continue();
        };
        request.onerror = () => reject(request.error ?? new Error("读取会话列表失败"));
      });
      await done;
      return items;
    },

    async children(parentId) {
      const db = await database;
      const transaction = db.transaction(META_STORE, "readonly");
      const done = transactionDone(transaction);
      const all = (await promisifyRequest(
        transaction.objectStore(META_STORE).getAll(),
      )) as ConversationSummary[];
      await done;
      return all
        .filter((meta) => meta.parentId === parentId)
        .sort((a, b) => a.updatedAt - b.updatedAt)
        .map(({ id, title, updatedAt, parentId: parent, anchor, turns, contextCount }) => ({
          id,
          title,
          updatedAt,
          parentId: parent,
          anchor,
          turns,
          contextCount,
        }));
    },

    async load(id) {
      const db = await database;
      const transaction = db.transaction([META_STORE, CONTENT_STORE], "readonly");
      const done = transactionDone(transaction);
      const meta = (await promisifyRequest(
        transaction.objectStore(META_STORE).get(id),
      )) as ConversationSummary | undefined;
      if (!meta) {
        await done;
        return undefined;
      }
      const content = (await promisifyRequest(
        transaction.objectStore(CONTENT_STORE).get(id),
      )) as ContentRecord | undefined;
      await done;
      if (!content) return undefined;
      return {
        id: meta.id,
        title: meta.title,
        updatedAt: meta.updatedAt,
        parentId: meta.parentId,
        anchor: meta.anchor,
        turns: meta.turns,
        contextCount: meta.contextCount,
        messages: content.messages,
      };
    },

    async save(conversation) {
      const db = await database;
      const transaction = db.transaction([META_STORE, CONTENT_STORE], "readwrite");
      const done = transactionDone(transaction);
      const metas = transaction.objectStore(META_STORE);
      const existing = (await promisifyRequest(metas.get(conversation.id))) as
        | ConversationSummary
        | undefined;
      // 子会话前面的 contextCount 条是从主会话继承来的，不算"问过几次"。
      const contextCount = existing?.contextCount ?? conversation.contextCount ?? 0;
      const turns = conversation.messages
        .slice(contextCount)
        .filter((message) => message.role === "user").length;
      metas.put({
        id: conversation.id,
        title:
          existing?.title ?? conversation.title ?? deriveTitle(conversation.messages),
        updatedAt: conversation.updatedAt,
        parentId: existing?.parentId ?? conversation.parentId,
        anchor: existing?.anchor ?? conversation.anchor,
        turns,
        contextCount,
      } satisfies ConversationSummary);
      transaction.objectStore(CONTENT_STORE).put({
        id: conversation.id,
        // 思考过程不存：它只在这一次对话里有意义，历史会话重开时也不用再看一遍。
        messages: withoutReasoning(conversation.messages),
      } satisfies ContentRecord);
      await done;
    },

    async rename(id, title) {
      const db = await database;
      const transaction = db.transaction(META_STORE, "readwrite");
      const done = transactionDone(transaction);
      const metas = transaction.objectStore(META_STORE);
      const existing = (await promisifyRequest(metas.get(id))) as ConversationSummary | undefined;
      if (existing) metas.put({ ...existing, title });
      await done;
    },

    async remove(id) {
      const db = await database;
      const transaction = db.transaction([META_STORE, CONTENT_STORE], "readwrite");
      const done = transactionDone(transaction);
      const metas = transaction.objectStore(META_STORE);
      const all = (await promisifyRequest(metas.getAll())) as ConversationSummary[];
      // 连挂在它下面的子会话一起删，别留下看不见的孤儿。
      const doomed = new Set([id]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const meta of all) {
          if (meta.parentId && doomed.has(meta.parentId) && !doomed.has(meta.id)) {
            doomed.add(meta.id);
            grew = true;
          }
        }
      }
      for (const target of doomed) {
        metas.delete(target);
        transaction.objectStore(CONTENT_STORE).delete(target);
      }
      await done;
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
