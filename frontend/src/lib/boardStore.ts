/** 画板笔迹存本机：一个会话一块画板，和会话历史分开存，清空画板不影响对话。 */

import { FIXED_PRESSURE, type Stroke } from "./board";
import { scopedDatabaseName } from "./userScope";

const DB_NAME = "asktolearn-board";
const DB_VERSION = 1;
const STORE = "boards";

/** 当前笔迹格式：坐标以画板宽度为单位、点带压力。没有 version 的记录是旧格式。 */
const BOARD_FORMAT = 2;
/**
 * 旧格式的 x、y 各自按画布宽、高归一化到 0~1，画布高度没存。旧面板停靠在窗口右边，
 * 高度大致是宽度的 1.8 倍，按这个比例把 y 换算成以宽度为单位。
 */
const LEGACY_HEIGHT_RATIO = 1.8;

interface LegacyStroke {
  width: number;
  points: { x: number; y: number }[];
}

interface BoardRecord {
  id: string;
  version?: number;
  strokes: Stroke[] | LegacyStroke[];
  updatedAt: number;
}

export function migrateStrokes(record: Pick<BoardRecord, "version" | "strokes">): Stroke[] {
  if (record.version === BOARD_FORMAT) return record.strokes as Stroke[];
  return (record.strokes as LegacyStroke[]).map(({ width, points }) => ({
    width,
    points: points.map(({ x, y }) => ({ x, y: y * LEGACY_HEIGHT_RATIO, p: FIXED_PRESSURE })),
  }));
}
export interface BoardStore {
  load(conversationId: string): Promise<Stroke[]>;
  /** 画板最后一次保存的时间（毫秒）；没存过是 undefined。 */
  updatedAt(conversationId: string): Promise<number | undefined>;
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

function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, DB_VERSION);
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
  name: string = scopedDatabaseName(DB_NAME),
): Promise<BoardStore> {
  const database = await openDatabase(factory, name);

  return {
    async load(conversationId) {
      const record = await promisifyRequest<BoardRecord | undefined>(
        database.transaction([STORE], "readonly").objectStore(STORE).get(conversationId),
      );
      return record ? migrateStrokes(record) : [];
    },
    async updatedAt(conversationId) {
      const record = await promisifyRequest<BoardRecord | undefined>(
        database.transaction([STORE], "readonly").objectStore(STORE).get(conversationId),
      );
      return record?.updatedAt;
    },
    async save(conversationId, strokes) {
      const transaction = database.transaction([STORE], "readwrite");
      transaction.objectStore(STORE).put({
        id: conversationId,
        version: BOARD_FORMAT,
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
