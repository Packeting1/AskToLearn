import { type FetchLike, backendFetch, getConfig } from "./backend";
import { call } from "./http";
import { composeQuestion, limitQuote } from "./quote";

export interface BookmarkSource {
  conversation_id: string;
  message_id: string | null;
  title: string;
}

export interface Bookmark {
  id: number;
  text: string;
  note: string;
  source: BookmarkSource | null;
  created_at: string;
}

/** 和后端备注的长度上限一致，超了后端会拒绝。 */
export const NOTE_MAX = 500;

/** 摘录正文的长度上限，和后端一致；整条回答比它长就收不进笔记本。 */
export const BOOKMARK_TEXT_MAX = 4000;

/** 一次取多少条：后端默认也是 50，上限 100。 */
export const PAGE_SIZE = 50;

export interface BookmarkPage {
  items: Bookmark[];
  /** `q` 过滤后的总数，不受分页影响。 */
  total: number;
  has_more: boolean;
}

const FILE_PREFIX = "file:";
const backendRequest = backendFetch(getConfig);

/** 复用来源锚点字段，兼容没有页码的旧文件摘录。 */
export function fileSource(fileId: string, name: string, page?: number): BookmarkSource {
  return {
    conversation_id: FILE_PREFIX + fileId,
    message_id: page === undefined ? null : `page:${page}`,
    title: Array.from(name).slice(0, 100).join(""),
  };
}

export function isFileSource(source: BookmarkSource): boolean {
  return source.conversation_id.startsWith(FILE_PREFIX);
}

export function fileSourceLocation(source: BookmarkSource): { id: string; page?: number } | undefined {
  if (!isFileSource(source)) return undefined;
  const id = source.conversation_id.slice(FILE_PREFIX.length);
  const match = /^page:([1-9]\d*)$/.exec(source.message_id ?? "");
  const page = match ? Number(match[1]) : undefined;
  return { id, page: Number.isSafeInteger(page) ? page : undefined };
}

/** 分页取一页，新的在前。老后端没有 `total` / `has_more`，这里按一页内推算。 */
export async function fetchNotebookPage(
  query = "",
  offset = 0,
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<BookmarkPage> {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  params.set("limit", String(PAGE_SIZE));
  if (offset > 0) params.set("offset", String(offset));
  const body = (await (await call(request, `/notebook?${params.toString()}`, "GET", undefined, signal)).json()) as {
    items: Bookmark[];
    total?: number;
    has_more?: boolean;
  };
  const total = body.total ?? offset + body.items.length;
  const loaded = offset + body.items.length;
  return {
    items: body.items,
    total,
    has_more: body.has_more ?? loaded < total,
  };
}

/** 没有会话可回（如真题、画板）时不给来源，只存摘录本身。 */
export async function addBookmark(
  text: string,
  source?: BookmarkSource,
  request: FetchLike = backendRequest,
) {
  await call(request, "/notebook", "POST", source ? { text, source } : { text });
}

export async function saveBookmarkNote(id: number, note: string, request: FetchLike = backendRequest) {
  await call(request, `/notebook/${id}`, "PATCH", { note });
}

export async function deleteBookmark(id: number, request: FetchLike = backendRequest) {
  await call(request, `/notebook/${id}`, "DELETE");
}

export async function clearNotebook(request: FetchLike = backendRequest) {
  await call(request, "/notebook", "DELETE");
}

export function quizPrompt(text: string): string {
  return composeQuestion(limitQuote(text), "围绕这段内容出一道题。");
}
