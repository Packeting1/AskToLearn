import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DRAFTS_STORAGE_KEY,
  DRAFT_TTL_MS,
  MAX_DRAFTS,
  createDraftWriter,
  discardDrafts,
  listDrafts,
  loadDraft,
  pruneDrafts,
  saveDraft,
} from "./drafts";

function memoryStorage(initial?: string) {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(DRAFTS_STORAGE_KEY, initial);
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("草稿的读写", () => {
  it("按会话分开存取，空文字清掉草稿", () => {
    const storage = memoryStorage();
    saveDraft("a", "泰勒公式", 1000, storage);
    saveDraft("b", "极限", 1000, storage);
    expect(loadDraft("a", 1000, storage)).toBe("泰勒公式");
    expect(loadDraft("b", 1000, storage)).toBe("极限");
    expect(loadDraft("c", 1000, storage)).toBe("");

    saveDraft("a", "  ", 2000, storage);
    expect(loadDraft("a", 2000, storage)).toBe("");
    expect(loadDraft("b", 2000, storage)).toBe("极限");
  });

  it("超过 30 天的草稿读不出来，下次写入时一并清掉", () => {
    const storage = memoryStorage();
    saveDraft("old", "旧", 0, storage);
    expect(loadDraft("old", DRAFT_TTL_MS - 1, storage)).toBe("旧");
    expect(loadDraft("old", DRAFT_TTL_MS, storage)).toBe("");

    saveDraft("new", "新", DRAFT_TTL_MS, storage);
    expect(Object.keys(JSON.parse(storage.getItem(DRAFTS_STORAGE_KEY) ?? "{}"))).toEqual(["new"]);
  });

  it("文字没变就不刷新时间", () => {
    const storage = memoryStorage();
    saveDraft("a", "一样", 100, storage);
    saveDraft("a", "一样", 5000, storage);
    expect(JSON.parse(storage.getItem(DRAFTS_STORAGE_KEY) ?? "{}").a.at).toBe(100);
  });

  it("最多留最近改过的 50 条", () => {
    const drafts = Object.fromEntries(
      Array.from({ length: MAX_DRAFTS + 5 }, (_, index) => [`k${index}`, { text: "x", at: index }]),
    );
    const kept = pruneDrafts(drafts, MAX_DRAFTS + 5);
    expect(Object.keys(kept)).toHaveLength(MAX_DRAFTS);
    expect(kept.k0).toBeUndefined();
    expect(kept[`k${MAX_DRAFTS + 4}`]).toBeDefined();
  });

  it("存储里是坏数据时当作没有草稿，不抛错", () => {
    expect(loadDraft("a", 0, memoryStorage("not json"))).toBe("");
    expect(loadDraft("a", 0, memoryStorage("[1,2]"))).toBe("");
    expect(loadDraft("a", 0, memoryStorage('{"a":{"text":1}}'))).toBe("");
    const full = { getItem: () => null, setItem: () => { throw new Error("quota"); } };
    expect(() => saveDraft("a", "x", 0, full)).not.toThrow();
  });
});

describe("createDraftWriter", () => {
  it("删除会话后，切换页面时未写完的草稿不会复活", () => {
    const storage = memoryStorage();
    const writer = createDraftWriter(500, storage);
    writer.write("new", "这个怎么理解", true, "摘录");
    writer.flush();
    expect(listDrafts(storage)[0]).toMatchObject({ id: "new", standalone: true, quote: "摘录" });
    writer.write("old", "还在编辑");
    discardDrafts(["old"], storage);
    writer.flush();
    expect(listDrafts(storage).map((draft) => draft.id)).toEqual(["new"]);
    writer.write("new", "追加问题", true);
    discardDrafts(undefined, storage);
    writer.flush();
    expect(listDrafts(storage)).toEqual([]);
  });

  it("停手之后才写一次，只写最后一版", () => {
    vi.useFakeTimers();
    const storage = memoryStorage();
    const writer = createDraftWriter(500, storage);
    writer.write("a", "一");
    vi.advanceTimersByTime(300);
    writer.write("a", "一二");
    vi.advanceTimersByTime(300);
    expect(loadDraft("a", Date.now(), storage)).toBe("");
    vi.advanceTimersByTime(300);
    expect(loadDraft("a", Date.now(), storage)).toBe("一二");
  });

  it("flush 立刻写出还没落盘的内容", () => {
    vi.useFakeTimers();
    const storage = memoryStorage();
    const writer = createDraftWriter(500, storage);
    writer.write("a", "还没停手");
    writer.flush();
    expect(loadDraft("a", Date.now(), storage)).toBe("还没停手");
    vi.advanceTimersByTime(1000);
    expect(loadDraft("a", Date.now(), storage)).toBe("还没停手");
  });
});
