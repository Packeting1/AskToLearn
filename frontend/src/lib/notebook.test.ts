import { describe, expect, it } from "vitest";

import {
  PAGE_SIZE,
  readNotebook,
  notebookMarkdown,
  comparePrompt,
  addBookmark,
  clearNotebook,
  deleteBookmark,
  fetchNotebookPage,
  fileSource,
  fileSourceLocation,
  isFileSource,
  quizPrompt,
  saveBookmarkNote,
} from "./notebook";

function respond(body: BodyInit | null = null, init?: ResponseInit) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const request = (input: RequestInfo | URL, requestInit?: RequestInit) => {
    calls.push({ url: String(input), init: requestInit });
    return Promise.resolve(new Response(body, init));
  };
  return { request, calls };
}

const SOURCE = { conversation_id: "c1", message_id: "m1", title: "极限" };

describe("笔记本接口", () => {
  const sample = { id: 1, text: "连续性", note: "易错", source: fileSource("internal", "高数.pdf", 4), created_at: "2026-12-01T08:00:00Z" };

  it("分页重复或无进展时中止导出", async () => {
    for (const items of [[sample], []]) {
      const { request } = respond(JSON.stringify({ items, total: 2, has_more: true }));
      await expect(readNotebook("连续", Infinity, undefined, request)).rejects.toThrow("刷新");
    }
  });

  it("导出保留正文、备注和来源页码，辨析只带截断后的摘录", () => {
    const result = notebookMarkdown([sample]);
    expect(result).toContain("高数.pdf》 · 第 4 页");
    expect(result).toContain("备注：易错");
    expect(result).toContain("连续性");
    expect(result).not.toContain("internal");
    const prompt = comparePrompt([sample, { ...sample, text: "长".repeat(1600) + "末尾" }]);
    expect(prompt).toContain("第一轮只问一道");
    expect(prompt).toContain("> 连续性");
    expect(prompt).not.toMatch(/高数|易错|末尾/);
  });

  it("读取一页，搜索词和翻页参数进查询串", async () => {
    const item = { id: 1, text: "洛必达", note: "", source: SOURCE, created_at: "2026-12-01T00:00:00Z" };
    const body = JSON.stringify({ items: [item], total: 120, has_more: true });
    const { request, calls } = respond(body);

    expect(await fetchNotebookPage("", 0, undefined, request)).toEqual({
      items: [item],
      total: 120,
      has_more: true,
    });
    await fetchNotebookPage("等价&", PAGE_SIZE * 2, undefined, request);

    expect(calls[0].url).toBe(`/notebook?limit=${PAGE_SIZE}`);
    expect(calls[1].url).toBe(
      `/notebook?q=%E7%AD%89%E4%BB%B7%26&limit=${PAGE_SIZE}&offset=${PAGE_SIZE * 2}`,
    );
  });

  it("旧后端没有 total 和 has_more 时按这一页推算", async () => {
    const item = { id: 1, text: "洛必达", note: "", source: SOURCE, created_at: "2026-12-01T00:00:00Z" };
    const { request } = respond(JSON.stringify({ items: [item] }));

    expect(await fetchNotebookPage("", 0, undefined, request)).toEqual({
      items: [item],
      total: 1,
      has_more: false,
    });
  });

  it("新增、改备注、删除、清空走对应的方法和路径", async () => {
    const { request, calls } = respond(null, { status: 204 });
    await addBookmark("摘录", SOURCE, request);
    await saveBookmarkNote(3, "要背", request);
    await deleteBookmark(3, request);
    await clearNotebook(request);

    expect(calls.map((c) => [c.init?.method, c.url])).toEqual([
      ["POST", "/notebook"],
      ["PATCH", "/notebook/3"],
      ["DELETE", "/notebook/3"],
      ["DELETE", "/notebook"],
    ]);
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ text: "摘录", source: SOURCE });
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({ note: "要背" });
  });

  it("后端拒绝时抛出它给的原因", async () => {
    const { request } = respond(JSON.stringify({ detail: "笔记本满了，先删一些" }), { status: 409 });
    await expect(addBookmark("摘录", SOURCE, request)).rejects.toThrow("笔记本满了，先删一些");
  });

  it("文件来源能和会话来源区分，考题带引用块", () => {
    expect(isFileSource(fileSource("abc", "真题.pdf"))).toBe(true);
    expect(fileSourceLocation(fileSource("abc", "真题.pdf", 23))).toEqual({ id: "abc", page: 23 });
    expect(fileSourceLocation(fileSource("abc", "真题.pdf"))).toEqual({ id: "abc" });
    expect(fileSourceLocation(SOURCE)).toBeUndefined();
    expect(isFileSource(SOURCE)).toBe(false);
    expect(quizPrompt("第一行\n第二行")).toBe("> 第一行\n> 第二行\n\n围绕这段内容出一道题。");
  });
});
