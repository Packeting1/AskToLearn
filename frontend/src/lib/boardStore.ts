/** 画板笔迹存本机：一个会话一块画板，和会话历史分开存，清空画板不影响对话。 */

import type { Stroke } from "./board";

const DB_NAME = "asktolearn-board";
const DB_VERSION = 1;
const STORE = "boards";

interface BoardRecord {
  id: string;
  strokes: Stroke[];
  updatedAt: number;
}

export interface BoardStore {
  load(conversationId: string): Promise<Stroke[]>;
  save(conversationId: string, strokes: Stroke[]): Promise<void>;
  clear(conversationId: string): Promise<void>;
  /** 清空全部画板（清空历史会话时用）。 */
  clearAll(): Promise<void>;
}

function promisifyRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function openBoardStore(
  factory: IDBFactory = globalThis.indexedDB,
): Promise<BoardStore> {
  const database = await openDatabase(factory);

  return {
    async load(conversationId) {
      const record = await promisifyRequest<BoardRecord | undefined>(
        database.transaction([STORE], "readonly").objectStore(STORE).get(conversationId),
      );
      return record?.strokes ?? [];
    },
    async save(conversationId, strokes) {
      const transaction = database.transaction([STORE], "readwrite");
      transaction.objectStore(STORE).put({
        id: conversationId,
        strokes,
        updatedAt: Date.now(),
      } satisfies BoardRecord);
      await transactionDone(transaction);
    },
    async clear(conversationId) {
      const transaction = database.transaction([STORE], "readwrite");
      transaction.objectStore(STORE).delete(conversationId);
      await transactionDone(transaction);
    },
    async clearAll() {
      const transaction = database.transaction([STORE], "readwrite");
      transaction.objectStore(STORE).clear();
      await transactionDone(transaction);
    },
  };
}
