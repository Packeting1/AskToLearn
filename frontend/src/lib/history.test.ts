import type { UIMessage } from "ai";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_LIMITS,
  type HistoryLimits,
  type StoredConversation,
  deriveTitle,
  openHistory,
} from "./history";

function message(id: string, text: string): UIMessage {
  return { id, role: "user", parts: [{ type: "text", text }] };
}

function imageMessage(id: string): UIMessage {
  return {
    id,
    role: "user",
    parts: [{ type: "file", mediaType: "image/jpeg", filename: "题目.jpg", url: "data:image/jpeg;base64,AA" }],
  };
}

function conversation(id: string, updatedAt: number, messages: UIMessage[]): StoredConversation {
  return { id, title: deriveTitle(messages), updatedAt, messages };
}

function freshStore(limits?: Partial<HistoryLimits>) {
  return openHistory(new IDBFactory(), `test-${Math.random()}`, {
    ...DEFAULT_LIMITS,
    ...limits,
  });
}

describe("deriveTitle", () => {
  it("用第一条提问，压缩空白并截断", () => {
    expect(deriveTitle([message("1", "  什么是  极限？ ")])).toBe("什么是 极限？");
    const long = deriveTitle([message("1", "长".repeat(100))]);
    expect(long).toHaveLength(31);
    expect(long.endsWith("…")).toBe(true);
  });

  it("只有图片时给说明，没有提问时用默认标题", () => {
    expect(deriveTitle([imageMessage("1")])).toBe("图片提问");
    expect(deriveTitle([])).toBe("新对话");
  });
});

describe("openHistory", () => {
  it("保存后能完整读回消息（含图片）", async () => {
    const store = freshStore();
    const messages = [imageMessage("m1"), { ...message("m2", "第 5738 题怎么算？"), role: "user" as const }];
    await store.save(conversation("c1", 10, messages));

    expect(await store.load("c1")).toEqual({
      id: "c1",
      title: "图片提问",
      updatedAt: 10,
      messages,
    });
    expect(await store.load("missing")).toBeUndefined();
  });

  it("列表按最近使用排序，且不读出消息内容", async () => {
    const store = freshStore();
    await store.save(conversation("old", 1, [message("m1", "旧问题")]));
    await store.save(conversation("new", 3, [message("m2", "新问题")]));
    await store.save(conversation("mid", 2, [message("m3", "中间")]));

    expect(await store.list()).toEqual([
      { id: "new", title: "新问题", updatedAt: 3 },
      { id: "mid", title: "中间", updatedAt: 2 },
      { id: "old", title: "旧问题", updatedAt: 1 },
    ]);
  });

  it("同一个 id 再保存时覆盖，不产生重复项", async () => {
    const store = freshStore();
    await store.save(conversation("c1", 1, [message("m1", "第一问")]));
    await store.save(conversation("c1", 5, [message("m1", "第一问"), message("m2", "追问")]));

    const items = await store.list();
    expect(items).toEqual([{ id: "c1", title: "第一问", updatedAt: 5 }]);
    expect((await store.load("c1"))?.messages).toHaveLength(2);
  });

  it("删除和清空", async () => {
    const store = freshStore();
    await store.save(conversation("c1", 1, [message("m1", "一")]));
    await store.save(conversation("c2", 2, [message("m2", "二")]));

    await store.remove("c1");
    expect((await store.list()).map((item) => item.id)).toEqual(["c2"]);
    expect(await store.load("c1")).toBeUndefined();

    await store.clear();
    expect(await store.list()).toEqual([]);
  });

  it("会话数量超限时删掉最旧的", async () => {
    const store = freshStore({ maxConversations: 2 });
    await store.save(conversation("c1", 1, [message("m1", "一")]));
    await store.save(conversation("c2", 2, [message("m2", "二")]));
    await store.save(conversation("c3", 3, [message("m3", "三")]));

    expect(await store.list()).toEqual([
      { id: "c3", title: "三", updatedAt: 3 },
      { id: "c2", title: "二", updatedAt: 2 },
    ]);
  });

  it("总量超限时删掉最旧的，最多留一条", async () => {
    const store = freshStore({ maxTotalChars: 1000 });
    const big = (id: string) => [message(id, "x".repeat(600))];

    await store.save(conversation("c1", 1, big("m1")));
    await store.save(conversation("c2", 2, big("m2")));
    expect((await store.list()).map((item) => item.id)).toEqual(["c2"]);

    await store.save(conversation("c3", 3, big("m3")));
    const items = await store.list();
    expect(items.map((item) => item.id)).toEqual(["c3"]);
    expect(await store.load("c1")).toBeUndefined();
  });

  it("单条会话自身就超限时仍然保留", async () => {
    const store = freshStore({ maxConversations: 1, maxTotalChars: 10 });
    await store.save(conversation("c1", 1, [message("m1", "x".repeat(500))]));
    expect((await store.list()).map((item) => item.id)).toEqual(["c1"]);
  });
});
