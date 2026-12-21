import type { UIMessage } from "ai";

import { forStorage, imagesOf, textOf } from "./messages";
import { includesFold, snippetAround } from "./search";
import { scopedDatabaseName } from "./userScope";

/** 侧栏分组的学科（`/classify` 认的四个；它回的 `other` 不在这里，按未分类处理）。 */
export type ConversationSubject = "politics" | "math2" | "english2" | "cs408";

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: number;
  /** 第一次保存的时间；子会话的气泡按它排，不会因为又问了一句就换位置。旧记录没有这一项，按 updatedAt 算。 */
  createdAt?: number;
  /** 子引用会话（BTW）才有：挂在哪个主会话上。有 parentId 或 anchor 的都不出现在侧栏列表里。 */
  parentId?: string;
  /** 子会话的来历：挂在主会话的哪条消息上，或是从哪个文件开出来的。 */
  anchor?: ChildAnchor;
  /** 子会话问过几次（用户消息条数），气泡上显示。 */
  turns?: number;
  /** 子会话开始时从主会话继承了几条消息当上下文，抽屉里不显示它们。 */
  contextCount?: number;
  /**
   * 学科分组：后台问一次 `/classify` 判出来的，只属于主会话（子会话不进侧栏，没有这一项）。
   * 没有就是"未分类"——旧记录、旧后端、判成 other 都是这种情况。
   */
  subject?: ConversationSubject;
  /** 学科下面的考点分组（后端给的考点名，可能为空串）。 */
  topic?: string;
  /**
   * 什么时候试着分过组（判断成功、判成 other、后端不支持都算）。
   * 有这一项就不再自动重试，免得同一条会话反复打模型、在分组之间来回跳。
   */
  classifiedAt?: number;
  /** 置顶的时间戳；有它就排在列表最前（后置顶的在上）。取消置顶就删掉这一项。 */
  pinned?: number;
}

export type ChildAnchor =
  | {
      kind: "message";
      /** 主会话里被引用的那条消息（画板开出来的用 `board:` 前缀，没有对应消息）。 */
      messageId: string;
      /** 引用的那段文字，气泡上显示它的开头。 */
      quote: string;
    }
  /** 从文件阅读器开出来的：不属于任何主会话，靠 fileId（内容标识）找回。 */
  | { kind: "file"; fileId: string; name: string };

/** 读出来的会话带完整消息；子会话前面接着父会话的前 contextCount 条。 */
export interface StoredConversation extends ConversationSummary {
  messages: UIMessage[];
}

/** 保存会话时给的东西：标题首次保存时按第一条提问生成。 */
export interface ConversationInput {
  id: string;
  updatedAt: number;
  /** 子会话传前缀加自己的全部消息，由这里切掉继承的前缀再存。 */
  messages: UIMessage[];
  parentId?: string;
  anchor?: ChildAnchor;
  contextCount?: number;
}

/** 一条会话的分组结果。`null` 表示问过了但分不出来（other / 后端没给学科）。 */
export interface ConversationGroup {
  subject: ConversationSubject;
  /** 考点名，后端没给就是空串。 */
  topic: string;
}

const TITLE_MAX_CHARS = 30;

/** 搜索最多返回多少条会话。 */
export const SEARCH_LIMIT = 50;

export interface SearchHit {
  id: string;
  title: string;
  updatedAt: number;
  pinned?: number;
  /** 命中消息文字时围绕关键词的一小段；只是标题命中就没有。 */
  snippet?: string;
  target?: { conversationId: string; messageId: string };
}

export interface SearchOptions {
  /** 过期的搜索用它丢掉：已取消时尽快返回空结果。 */
  signal?: AbortSignal;
  limit?: number;
}

const DB_NAME = "asktolearn";
const DB_VERSION = 2;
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

/**
 * 子会话只存自己的消息，前 contextCount 条从父会话取。父会话只会往后追加，所以前缀不会变；
 * 但父会话缺失、比 contextCount 短、或消息对不上时，宁可把完整消息留在子会话里（contextCount 置 0）也不丢数据。
 */
function splitContext(
  parent: UIMessage[] | undefined,
  messages: UIMessage[],
  contextCount: number,
): { contextCount: number; own: UIMessage[] } {
  const intact =
    contextCount === 0 ||
    (parent !== undefined &&
      parent.length >= contextCount &&
      messages.length >= contextCount &&
      parent.slice(0, contextCount).every((message, index) => message.id === messages[index].id));
  return intact
    ? { contextCount, own: messages.slice(contextCount) }
    : { contextCount: 0, own: messages };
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

/**
 * v1 里子会话完整复制了主会话的消息、锚点没有 kind：改成只存分叉之后的消息。
 * 全程用回调发请求：升级事务在事件回调之外会变成 inactive，await 之后再发请求会抛 TransactionInactiveError。
 */
function migrateChildren(transaction: IDBTransaction): void {
  const metas = transaction.objectStore(META_STORE);
  const contents = transaction.objectStore(CONTENT_STORE);
  const all = metas.getAll();
  all.onsuccess = () => {
    for (const meta of all.result as ConversationSummary[]) {
      if (!meta.anchor) continue;
      const anchor = { ...meta.anchor, kind: "message" } as ChildAnchor;
      const content = contents.get(meta.id);
      content.onsuccess = () => {
        const stored = content.result as ContentRecord | undefined;
        if (!stored) {
          metas.put({ ...meta, anchor });
          return;
        }
        if (!meta.parentId || !meta.contextCount) {
          metas.put({ ...meta, anchor, contextCount: 0 });
          return;
        }
        const parent = contents.get(meta.parentId);
        parent.onsuccess = () => {
          const { contextCount, own } = splitContext(
            (parent.result as ContentRecord | undefined)?.messages,
            stored.messages,
            meta.contextCount ?? 0,
          );
          metas.put({ ...meta, anchor, contextCount });
          contents.put({ id: meta.id, messages: own } satisfies ContentRecord);
        };
      };
    }
  };
}

function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: "id" }).createIndex("updatedAt", "updatedAt");
      }
      if (!db.objectStoreNames.contains(CONTENT_STORE)) {
        db.createObjectStore(CONTENT_STORE, { keyPath: "id" });
      }
      // 迁移失败整个事务回滚，留在 v1，不留下改了一半的数据。
      if (event.oldVersion >= 1 && event.oldVersion < 2 && request.transaction) {
        migrateChildren(request.transaction);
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
  /** 置顶的在前，其余按最近使用排序的会话列表（可按 offset/limit 分批取），不含消息内容和子会话。 */
  list(options?: ListOptions): Promise<ConversationSummary[]>;
  /** 某个主会话下挂着的子会话（BTW），按创建时间排。 */
  children(parentId: string): Promise<ConversationSummary[]>;
  /** 从某个文件（见 fileId）开出来的子会话，按创建时间排。 */
  byFile(fileId: string): Promise<ConversationSummary[]>;
  /** 本机有没有这个会话（主会话或子会话），不读消息内容。 */
  has(id: string): Promise<boolean>;
  /** 只读元数据（不含消息）：判断这条会话要不要补分类、标题是什么。 */
  get(id: string): Promise<ConversationSummary | undefined>;
  load(id: string): Promise<StoredConversation | undefined>;
  /** 首次保存用第一条提问当标题；之后只更新内容和时间，用户改过的标题不会被覆盖。 */
  save(conversation: ConversationInput): Promise<void>;
  /** 只改标题，不动消息和排序。 */
  rename(id: string, title: string): Promise<void>;
  /**
   * 只改分组，不动消息、标题和排序。`group` 传 null 表示试过了但分不出来，
   * 只写下 `classifiedAt`（以后不再自动重试），不写 subject / topic。
   */
  setGroup(id: string, group: ConversationGroup | null, at?: number): Promise<void>;
  /**
   * 搜标题和消息文字（先标题、再正文，各自按最近更新排）。子会话的命中算在它的主会话头上，
   * 文件阅读器里的子会话不属于任何主会话，不参与。
   */
  search(query: string, options?: SearchOptions): Promise<SearchHit[]>;
  /** 置顶（传时间戳）或取消置顶（传 null）；只改这一项，不动消息、标题和排序时间。 */
  setPinned(id: string, at: number | null): Promise<void>;
  /** 删主会话时连它直接挂着的子会话一起删（子会话不再嵌套）。 */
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
  name: string = scopedDatabaseName(DB_NAME),
): HistoryStore {
  const database = openDatabase(factory, name);

  /** 子会话的元数据都很小，直接全读出来筛。 */
  async function sessionsWhere(
    match: (meta: ConversationSummary) => boolean,
  ): Promise<ConversationSummary[]> {
    const db = await database;
    const transaction = db.transaction(META_STORE, "readonly");
    const done = transactionDone(transaction);
    const all = (await promisifyRequest(
      transaction.objectStore(META_STORE).getAll(),
    )) as ConversationSummary[];
    await done;
    return all
      .filter(match)
      .sort((a, b) => (a.createdAt ?? a.updatedAt) - (b.createdAt ?? b.updatedAt));
  }

  /** 所有主会话的元数据，最近更新的在前。元数据只有标题和时间，几百条也不重。 */
  async function mainConversations(): Promise<ConversationSummary[]> {
    const db = await database;
    const transaction = db.transaction(META_STORE, "readonly");
    const done = transactionDone(transaction);
    const all = (await promisifyRequest(
      transaction.objectStore(META_STORE).index("updatedAt").getAll(),
    )) as ConversationSummary[];
    await done;
    // 子会话只在主会话的消息和文件阅读器里出现，不进侧栏列表；分页也不能数它。
    return all.filter((meta) => !meta.parentId && !meta.anchor).reverse();
  }

  /** 这几条会话（主会话加它的子会话）里，第一处命中关键词的消息片段。 */
  async function firstSnippet(ids: string[], query: string) {
    const db = await database;
    const transaction = db.transaction(CONTENT_STORE, "readonly");
    const done = transactionDone(transaction);
    const contents = transaction.objectStore(CONTENT_STORE);
    let found: Pick<SearchHit, "snippet" | "target"> | undefined;
    for (const id of ids) {
      const record = (await promisifyRequest(contents.get(id))) as ContentRecord | undefined;
      for (const message of record?.messages ?? []) {
        const snippet = snippetAround(textOf(message), query);
        if (snippet) {
          found = { snippet, target: { conversationId: id, messageId: message.id } };
          break;
        }
      }
      if (found) break;
    }
    await done;
    return found;
  }

  return {
    async list(options = {}) {
      const { offset = 0, limit } = options;
      const main = await mainConversations();
      // 置顶项永远在最前，所以分页只在这条拼好的序列上切，置顶项不会跨页重复或丢失。
      const pinned = main
        .filter((meta) => meta.pinned !== undefined)
        .sort((a, b) => (b.pinned ?? 0) - (a.pinned ?? 0));
      const rest = main.filter((meta) => meta.pinned === undefined);
      return [...pinned, ...rest]
        .slice(offset, limit === undefined ? undefined : offset + limit)
        .map((meta) => ({
          id: meta.id,
          title: meta.title,
          updatedAt: meta.updatedAt,
          // 分组字段要跟着列表一起给，侧栏才能直接按学科 / 考点排（旧记录没有，就是未分类）。
          ...(meta.subject ? { subject: meta.subject } : {}),
          ...(meta.topic ? { topic: meta.topic } : {}),
          ...(meta.classifiedAt !== undefined ? { classifiedAt: meta.classifiedAt } : {}),
          ...(meta.pinned !== undefined ? { pinned: meta.pinned } : {}),
        }));
    },

    children: (parentId) => sessionsWhere((meta) => meta.parentId === parentId),

    byFile: (fileId) =>
      sessionsWhere((meta) => meta.anchor?.kind === "file" && meta.anchor.fileId === fileId),

    async has(id) {
      const db = await database;
      const transaction = db.transaction(META_STORE, "readonly");
      const done = transactionDone(transaction);
      const key = await promisifyRequest(transaction.objectStore(META_STORE).getKey(id));
      await done;
      return key !== undefined;
    },

    async get(id) {
      const db = await database;
      const transaction = db.transaction(META_STORE, "readonly");
      const done = transactionDone(transaction);
      const meta = (await promisifyRequest(
        transaction.objectStore(META_STORE).get(id),
      )) as ConversationSummary | undefined;
      await done;
      return meta;
    },

    async load(id) {
      const db = await database;
      const transaction = db.transaction([META_STORE, CONTENT_STORE], "readonly");
      const done = transactionDone(transaction);
      const contents = transaction.objectStore(CONTENT_STORE);
      const meta = (await promisifyRequest(
        transaction.objectStore(META_STORE).get(id),
      )) as ConversationSummary | undefined;
      const content = meta
        ? ((await promisifyRequest(contents.get(id))) as ContentRecord | undefined)
        : undefined;
      const parent =
        meta?.parentId && meta.contextCount
          ? ((await promisifyRequest(contents.get(meta.parentId))) as ContentRecord | undefined)
          : undefined;
      await done;
      if (!meta || !content) return undefined;
      const inherited = parent?.messages.slice(0, meta.contextCount) ?? [];
      return { ...meta, messages: [...inherited, ...content.messages] };
    },

    async save(conversation) {
      const db = await database;
      const transaction = db.transaction([META_STORE, CONTENT_STORE], "readwrite");
      const done = transactionDone(transaction);
      const metas = transaction.objectStore(META_STORE);
      const contents = transaction.objectStore(CONTENT_STORE);
      const existing = (await promisifyRequest(metas.get(conversation.id))) as
        | ConversationSummary
        | undefined;
      const parentId = existing?.parentId ?? conversation.parentId;
      const parent = parentId
        ? ((await promisifyRequest(contents.get(parentId))) as ContentRecord | undefined)
        : undefined;
      const { contextCount, own } = splitContext(
        parent?.messages,
        conversation.messages,
        existing?.contextCount ?? conversation.contextCount ?? 0,
      );
      metas.put({
        id: conversation.id,
        title: existing?.title ?? deriveTitle(own),
        updatedAt: conversation.updatedAt,
        createdAt: existing ? (existing.createdAt ?? existing.updatedAt) : conversation.updatedAt,
        parentId,
        anchor: existing?.anchor ?? conversation.anchor,
        turns: own.filter((message) => message.role === "user").length,
        contextCount,
        // 分类只由 setGroup 写：后面的保存不能把已经分好的组抹掉。
        ...(existing?.subject ? { subject: existing.subject } : {}),
        ...(existing?.topic ? { topic: existing.topic } : {}),
        ...(existing?.classifiedAt !== undefined
          ? { classifiedAt: existing.classifiedAt }
          : {}),
        ...(existing?.pinned !== undefined ? { pinned: existing.pinned } : {}),
      } satisfies ConversationSummary);
      contents.put({
        id: conversation.id,
        // 思考过程不存：它只在这一次对话里有意义，历史会话重开时也不用再看一遍。
        messages: forStorage(own),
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

    async setGroup(id, group, at = Date.now()) {
      const db = await database;
      const transaction = db.transaction(META_STORE, "readwrite");
      const done = transactionDone(transaction);
      const metas = transaction.objectStore(META_STORE);
      const existing = (await promisifyRequest(metas.get(id))) as ConversationSummary | undefined;
      if (existing) {
        // 整个对象写回去：updatedAt 不动，列表顺序和滚动位置都不会跳。
        const next: ConversationSummary = { ...existing, classifiedAt: at };
        delete next.subject;
        delete next.topic;
        if (group) {
          next.subject = group.subject;
          next.topic = group.topic;
        }
        metas.put(next);
      }
      await done;
    },

    async search(query, { signal, limit = SEARCH_LIMIT } = {}) {
      const main = await mainConversations();
      const hits: SearchHit[] = [];
      const seen = new Set<string>();
      const hitOf = (meta: ConversationSummary): SearchHit => ({
        id: meta.id,
        title: meta.title,
        updatedAt: meta.updatedAt,
        ...(meta.pinned !== undefined ? { pinned: meta.pinned } : {}),
      });
      for (const meta of main) {
        if (hits.length >= limit) break;
        if (!includesFold(meta.title, query)) continue;
        seen.add(meta.id);
        hits.push(hitOf(meta));
      }

      const childrenOf = new Map<string, string[]>();
      const db = await database;
      const transaction = db.transaction(META_STORE, "readonly");
      const done = transactionDone(transaction);
      const everything = (await promisifyRequest(
        transaction.objectStore(META_STORE).getAll(),
      )) as ConversationSummary[];
      await done;
      for (const meta of everything) {
        if (!meta.parentId) continue;
        childrenOf.set(meta.parentId, [...(childrenOf.get(meta.parentId) ?? []), meta.id]);
      }

      // 首问常被自动用作标题。标题优先展示，同时让长会话也能回到那条首问。
      for (let index = 0; index < hits.length; index += 1) {
        if (signal?.aborted) return [];
        const hit = hits[index];
        const match = await firstSnippet([hit.id, ...(childrenOf.get(hit.id) ?? [])], query);
        if (match) hits[index] = { ...hit, target: match.target };
      }
      // 正文要一条一条读出来比对，所以按最近更新的顺序走、凑够条数就停。
      for (const meta of main) {
        if (hits.length >= limit) break;
        if (signal?.aborted) return [];
        if (seen.has(meta.id)) continue;
        const snippet = await firstSnippet([meta.id, ...(childrenOf.get(meta.id) ?? [])], query);
        if (snippet) hits.push({ ...hitOf(meta), ...snippet });
      }
      return signal?.aborted ? [] : hits;
    },

    async setPinned(id, at) {
      const db = await database;
      const transaction = db.transaction(META_STORE, "readwrite");
      const done = transactionDone(transaction);
      const metas = transaction.objectStore(META_STORE);
      const existing = (await promisifyRequest(metas.get(id))) as ConversationSummary | undefined;
      if (existing) {
        const next: ConversationSummary = { ...existing };
        if (at === null) delete next.pinned;
        else next.pinned = at;
        metas.put(next);
      }
      await done;
    },

    async remove(id) {
      const db = await database;
      const transaction = db.transaction([META_STORE, CONTENT_STORE], "readwrite");
      const done = transactionDone(transaction);
      const metas = transaction.objectStore(META_STORE);
      const all = (await promisifyRequest(metas.getAll())) as ConversationSummary[];
      const contents = transaction.objectStore(CONTENT_STORE);
      for (const meta of all) {
        if (meta.id !== id && meta.parentId !== id) continue;
        metas.delete(meta.id);
        contents.delete(meta.id);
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
