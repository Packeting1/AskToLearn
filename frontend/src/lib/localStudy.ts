import { openHistory, type HistoryStore } from "./history";
import { textOf, type ToolCall } from "./messages";
import { loadPdfjs, pdfDataUrls } from "./pdf";
import { openReadingLibrary } from "./readingLibrary";

let history: HistoryStore | undefined;

export function excerpt(text: string, query: string) {
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) return "";
  const start = Math.max(0, index - 80);
  return `${start ? "…" : ""}${text.slice(start, start + 320)}${text.length > start + 320 ? "…" : ""}`;
}

export async function historyPreview(store: HistoryStore, current: string, query: string, id = "", signal?: AbortSignal) {
  const hits = query ? await store.search(query, { signal }) : [];
  const latest = !query && !id ? (await store.list()).filter(item => item.id !== current)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id : undefined;
  const ids = query ? hits.map(hit => hit.target?.conversationId ?? hit.id) : [id || latest];
  const output: string[] = [];
  for (const key of new Set(ids)) {
    if (signal?.aborted) break;
    if (!key || key === current) continue;
    const item = await store.load(key);
    if (!item) continue;
    const turns = item.messages.slice(item.contextCount ?? 0).filter(m => m.role !== "system" && textOf(m));
    const quotes = turns.map(m => {
      const text = excerpt(textOf(m), query);
      return text ? `${m.role === "user" ? "学生" : "AI"}「${text}」` : "";
    }).filter(Boolean).slice(query ? -2 : -4);
    const header = `《${item.title.slice(0, 90)}》 · ${new Date(item.updatedAt).toLocaleDateString("zh-CN")} · ${item.id}`;
    if (!query) quotes.unshift(`共 ${turns.filter(m => m.role === "user").length} 次提问，${item.topic ? `考点 ${item.topic}，` : ""}以下为末尾摘录`);
    if (quotes.length) output.push([header, ...quotes].join("\n"));
    if (output.length === 4) break;
  }
  return output;
}

async function materials(query: string, filename: string, page: number, signal: AbortSignal) {
  const library = await openReadingLibrary();
  const output: string[] = [];
  let unreadable = 0;
  try {
    const files = (await library.list()).filter(item => item.kind !== "image" &&
      item.name.toLowerCase().includes(filename.toLowerCase())).sort((a, b) =>
      (b.openedAt ?? b.addedAt) - (a.openedAt ?? a.addedAt));
    for (const item of files.slice(0, 6)) {
      if (signal.aborted || output.length >= 5) break;
      try {
        const file = await library.read(item);
        if (!file) { unreadable++; continue; }
        const bytes = await file.arrayBuffer();
        if (item.kind === "word") {
          const doc = await (await import("mammoth")).extractRawText({ arrayBuffer: bytes });
          const text = excerpt(doc.value, query);
          if (text) output.push(`《${item.name}》 · Word 原文\n${text}`);
          continue;
        }
        const pdf = await loadPdfjs();
        const task = pdf.getDocument({ data: bytes, ...pdfDataUrls(), cMapPacked: true, password: "" });
        try {
          const doc = await task.promise;
          for (let n = page; n <= Math.min(doc.numPages, page + 29) && output.length < 5; n++) {
            if (signal.aborted) break;
            const sheet = await doc.getPage(n);
            const content = await sheet.getTextContent();
            const text = excerpt(content.items.map(i => "str" in i ? i.str : "").join(""), query);
            if (text) output.push(`《${item.name}》 · 第 ${n} 页\n${text}`);
            sheet.cleanup();
          }
        } finally { await task.destroy(); }
      } catch { unreadable++; }
    }
    return { excerpts: output, unreadable };
  } finally { library.close(); }
}

export function localRequest(tool: ToolCall) {
  const args = (tool.input ?? {}) as Record<string, unknown>;
  const field = (key: string) => typeof args[key] === "string" ? args[key].trim().slice(0, 200) : "";
  const query = field("query");
  const id = field("conversation_id");
  const file = field("filename");
  const page = typeof args.page === "number" && Number.isSafeInteger(args.page) && args.page > 0 ? args.page : 1;
  const summary = tool.name === "get_session_summary";
  const material = tool.name === "search_materials";
  return {
    title: summary ? (id ? "回顾指定会话" : "回顾上次会话") : material ? "查找本机资料" : "查找历史对话",
    detail: summary ? "仅摘录会话概况和最后几条问答" : `查找「${query}」${material ? ` · ${file || "最近 6 份资料"}，PDF 从第 ${page} 页起查 30 页，仅检索文字` : ""}`,
    async preview(current: string, signal: AbortSignal) {
      if (!summary && !query) throw new Error("需要关键词");
      if (material) return materials(query, file, page, signal);
      history ??= openHistory();
      return { excerpts: await historyPreview(history, current, summary ? "" : query, summary ? id : "", signal), unreadable: 0 };
    },
  };
}
