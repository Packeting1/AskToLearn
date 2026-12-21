import { fileId } from "./fileId";
import { fileKind } from "./fileViewer";
import { scopedDatabaseName } from "./userScope";

const DATABASE = "asktolearn-reading";
const DOCUMENTS = "documents";
const FILES = "files";

/** 旧锚点只看首尾。大文件按块校验中间内容，同时保留旧前缀用于查找历史对话。 */
async function documentId(file: File) {
  const legacy = await fileId(file);
  if (file.size <= 128 * 1024) return legacy;
  const block = 4 * 1024 * 1024;
  const hashes: ArrayBuffer[] = [];
  for (let offset = 0; offset < file.size; offset += block) {
    const chunk = await file.slice(offset, offset + block).arrayBuffer();
    hashes.push(await crypto.subtle.digest("SHA-256", chunk));
  }
  const digest = await crypto.subtle.digest("SHA-256", await new Blob(hashes).arrayBuffer());
  return `${legacy}.${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export type ReadingPosition =
  | { kind: "pdf"; page: number }
  | { kind: "word"; progress: number };

export interface ReadingDocument {
  id: string;
  name: string;
  kind: "pdf" | "word" | "image";
  size: number;
  addedAt: number;
  openedAt?: number;
  pinned?: boolean;
  position?: ReadingPosition;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("本机存储操作中断"));
  });
}

export async function openReadingLibrary(
  factory?: IDBFactory,
  name: string = scopedDatabaseName(DATABASE),
) {
  const request = (factory ?? globalThis.indexedDB).open(name, 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore(DOCUMENTS, { keyPath: "id" });
    request.result.createObjectStore(FILES);
  };
  const db = await requestResult(request);
  db.onversionchange = () => db.close();

  async function change(id: string, update: (item: ReadingDocument) => ReadingDocument) {
    const transaction = db.transaction(DOCUMENTS, "readwrite");
    const items = transaction.objectStore(DOCUMENTS);
    const request = items.get(id);
    request.onsuccess = () => {
      const existing = request.result as ReadingDocument | undefined;
      if (existing) items.put(update(existing));
    };
    await transactionDone(transaction);
  }

  return {
    close: () => db.close(),
    get: (id: string) => requestResult<ReadingDocument | undefined>(
      db.transaction(DOCUMENTS).objectStore(DOCUMENTS).get(id),
    ),
    list: () => requestResult<ReadingDocument[]>(db.transaction(DOCUMENTS).objectStore(DOCUMENTS).getAll()),
    async add(file: File, now = Date.now()): Promise<ReadingDocument> {
      const kind = fileKind(file.name);
      if (kind === "other" || /\.doc$/i.test(file.name)) {
        throw new Error("请选择 PDF、Word（.docx）或图片");
      }
      if (file.size === 0) throw new Error("文件是空的");
      const id = await documentId(file);
      const transaction = db.transaction([DOCUMENTS, FILES], "readwrite");
      const items = transaction.objectStore(DOCUMENTS);
      const request = items.get(id);
      const fresh: ReadingDocument = { id, name: file.name, kind, size: file.size, addedAt: now };
      let result = fresh;
      request.onsuccess = () => {
        const existing = request.result as ReadingDocument | undefined;
        if (existing) result = existing;
        else items.add(fresh);
        // 列表只读元数据。iPad 打开第一个资料时无需先把库里其他文件读进内存。
        transaction.objectStore(FILES).put(file.slice(0, file.size, file.type), id);
      };
      await transactionDone(transaction);
      return result;
    },
    async read(item: ReadingDocument): Promise<File | undefined> {
      const bytes = await requestResult<Blob | undefined>(
        db.transaction(FILES).objectStore(FILES).get(item.id),
      );
      return bytes && new File([bytes], item.name, { type: bytes.type });
    },
    opened: (id: string, now = Date.now()) => change(id, (item) => ({ ...item, openedAt: now })),
    pin: (id: string, pinned: boolean) => change(id, (item) => ({ ...item, pinned })),
    position: (id: string, position: ReadingPosition) => change(id, (item) => ({ ...item, position })),
    async remove(id: string) {
      const transaction = db.transaction([DOCUMENTS, FILES], "readwrite");
      transaction.objectStore(DOCUMENTS).delete(id);
      transaction.objectStore(FILES).delete(id);
      await transactionDone(transaction);
    },
  };
}

export function formatFileSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}
