import { IDBFactory } from "fake-indexeddb";
import type { UIMessage } from "ai";
import { expect, it, vi } from "vitest";
import { openHistory } from "./history";
import { historyPreview, localRequest } from "./localStudy";
import { answerBlocks, resumeTrigger, skipPending } from "./messages";
import { openReadingLibrary } from "./readingLibrary";

it("本机跨会话取原文，区分学生与 AI，回顾时跳过当前对话", async () => {
  const store = openHistory(new IDBFactory());
  for (const id of ["other", "current"]) {
    await store.save({ id, updatedAt: id === "current" ? 2 : 1, messages: [
      { id: "a", role: "user", parts: [{ type: "text", text: "rwnd 是发送窗口吗" }] },
      { id: "b", role: "assistant", parts: [{ type: "text", text: "rwnd 是接收窗口" }] },
    ] });
  }
  const result = await historyPreview(store, "current", "RWND");
  expect(result).toHaveLength(1);
  expect(result[0]).toContain("学生「rwnd 是发送窗口吗」");
  expect(result[0]).toContain("AI「rwnd 是接收窗口」");
  expect((await historyPreview(store, "current", ""))[0]).toContain("共 1 次提问");
});

it("PDF 查询从指定页开始，预览包含页码且关闭文件", async () => {
  const destroy = vi.fn();
  const getPage = vi.fn(async () => ({ getTextContent: async () => ({ items: [{ str: "窗口" }] }), cleanup: vi.fn() }));
  vi.stubGlobal("indexedDB", new IDBFactory());
  const pdf = await import("./pdf");
  vi.spyOn(pdf, "loadPdfjs").mockResolvedValue({ getDocument: () => ({ promise: Promise.resolve({ numPages: 2, getPage }), destroy }) } as unknown as typeof import("pdfjs-dist"));
  vi.spyOn(pdf, "pdfDataUrls").mockReturnValue({ cMapUrl: "", standardFontDataUrl: "" });
  try {
    const store = await openReadingLibrary();
    await store.add(new File(["test"], "讲义.pdf"));
    store.close();
    const request = localRequest({ key: "1", name: "search_materials", state: "input-available", input: { query: "窗口", page: 2 } });
    expect(await request.preview("", new AbortController().signal)).toEqual({ excerpts: ["《讲义.pdf》 · 第 2 页\n窗口"], unreadable: 0 });
    expect(getPage).toHaveBeenCalledExactlyOnceWith(2);
    expect(destroy).toHaveBeenCalledOnce();
    getPage.mockRejectedValueOnce(new Error("坏文件"));
    expect(await request.preview("", new AbortController().signal)).toEqual({ excerpts: [], unreadable: 1 });
  } finally { vi.restoreAllMocks(); vi.unstubAllGlobals(); }
});

it.each(["search_learning_history", "search_materials", "get_session_summary", "start_targeted_drill"])("%s 进入卡片、跳过后不会挂起", name => {
  const message: UIMessage = { id: "a", role: "assistant", parts: [{ type: "dynamic-tool", toolName: name, input: {}, state: "input-available", toolCallId: "t" }] };
  expect(answerBlocks(message)[0].kind).toBe("card");
  expect(resumeTrigger([message])).toBeUndefined();
  expect(resumeTrigger(skipPending([message]))).toBe(name === "start_targeted_drill" ? undefined : "t");
});
