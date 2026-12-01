import type { UIMessage } from "ai";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";

import { type StoredConversation, deriveTitle, openHistory } from "./history";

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

function conversation(
  id: string,
  updatedAt: number,
  messages: UIMessage[],
): Omit<StoredConversation, "title"> {
  return { id, updatedAt, messages };
}

function freshStore() {
  return openHistory(new IDBFactory(), `test-${Math.random()}`);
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
      createdAt: 10,
      parentId: undefined,
      anchor: undefined,
      turns: 2,
      contextCount: 0,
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

  it("按 offset / limit 分批取，跨页不重复", async () => {
    const store = freshStore();
    for (let time = 1; time <= 5; time++) {
      await store.save(conversation(`c${time}`, time, [message(`m${time}`, `第 ${time} 条`)]));
    }

    expect(await store.list({ limit: 2 })).toEqual([
      { id: "c5", title: "第 5 条", updatedAt: 5 },
      { id: "c4", title: "第 4 条", updatedAt: 4 },
    ]);
    expect(await store.list({ offset: 2, limit: 2 })).toEqual([
      { id: "c3", title: "第 3 条", updatedAt: 3 },
      { id: "c2", title: "第 2 条", updatedAt: 2 },
    ]);
    expect(await store.list({ offset: 4, limit: 2 })).toEqual([
      { id: "c1", title: "第 1 条", updatedAt: 1 },
    ]);
    expect(await store.list({ offset: 9, limit: 2 })).toEqual([]);
  });

  it("同一个 id 再保存时覆盖，不产生重复项", async () => {
    const store = freshStore();
    await store.save(conversation("c1", 1, [message("m1", "第一问")]));
    await store.save(conversation("c1", 5, [message("m1", "第一问"), message("m2", "追问")]));

    const items = await store.list();
    expect(items).toEqual([{ id: "c1", title: "第一问", updatedAt: 5 }]);
    expect((await store.load("c1"))?.messages).toHaveLength(2);
  });

  it("改过标题后继续对话，标题保留；改名不动消息和排序", async () => {
    const store = freshStore();
    await store.save(conversation("c1", 1, [message("m1", "第一问")]));
    await store.save(conversation("c2", 2, [message("m2", "另一条")]));

    await store.rename("c1", "极限专题");
    await store.rename("missing", "不存在");
    expect(await store.list()).toEqual([
      { id: "c2", title: "另一条", updatedAt: 2 },
      { id: "c1", title: "极限专题", updatedAt: 1 },
    ]);

    await store.save(conversation("c1", 9, [message("m1", "第一问"), message("m3", "追问")]));
    expect((await store.list())[0]).toEqual({ id: "c1", title: "极限专题", updatedAt: 9 });
    expect((await store.load("c1"))?.messages).toHaveLength(2);
  });

  it("思考过程不写进存储", async () => {
    const store = freshStore();
    const answer: UIMessage = {
      id: "a1",
      role: "assistant",
      parts: [
        { type: "reasoning", text: "先查资料", state: "done" },
        { type: "source-url", sourceId: "s1", url: "https://a.com/", title: "甲" },
        { type: "text", text: "答案", state: "done" },
      ],
    };
    await store.save(conversation("c1", 1, [message("m1", "问题"), answer]));

    const stored = await store.load("c1");
    expect(stored?.messages[1].parts.map((part) => part.type)).toEqual(["source-url", "text"]);
    // 存的是副本，内存里这条消息还在用，不能顺手改掉它的片段。
    expect(answer.parts).toHaveLength(3);
  });

  it("保存不会删掉旧会话（不自动清理）", async () => {
    const store = freshStore();
    for (let time = 1; time <= 60; time++) {
      await store.save(conversation(`c${time}`, time, [message(`m${time}`, "x".repeat(2000))]));
    }
    expect(await store.list({ limit: 100 })).toHaveLength(60);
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

  it("子会话不进侧栏，按主会话查得到，带着挂在哪段话上", async () => {
    const store = freshStore();
    await store.save(conversation("main", 1, [message("m1", "主会话")]));
    await store.save({
      id: "btw",
      updatedAt: 2,
      title: "顺便一提",
      parentId: "main",
      anchor: { messageId: "a1", quote: "这里有一段被引用的话" },
      contextCount: 1,
      messages: [
        message("m1", "主会话"),
        { ...message("m2", "顺便问一句"), role: "user" as const },
      ],
    });

    expect((await store.list()).map((item) => item.id)).toEqual(["main"]);
    expect(await store.children("main")).toEqual([
      {
        id: "btw",
        title: "顺便一提",
        updatedAt: 2,
        createdAt: 2,
        parentId: "main",
        anchor: { messageId: "a1", quote: "这里有一段被引用的话" },
        turns: 1,
        contextCount: 1,
      },
    ]);

    // 分页也不能把子会话数进去。
    expect(await store.list({ limit: 1 })).toHaveLength(1);
    expect(await store.list({ offset: 1, limit: 1 })).toEqual([]);
  });

  it("子会话继续聊：挂载点、上下文条数不变，问的次数跟着涨", async () => {
    const store = freshStore();
    await store.save(conversation("main", 1, [message("m1", "主会话")]));
    await store.save({
      id: "btw",
      updatedAt: 2,
      title: "顺便一提",
      parentId: "main",
      anchor: { messageId: "a1", quote: "引用" },
      contextCount: 1,
      messages: [message("m1", "主会话")],
    });

    await store.save({
      id: "btw",
      updatedAt: 5,
      messages: [message("m1", "主会话"), message("m2", "追问"), message("m3", "再追问")],
    });

    const [child] = await store.children("main");
    expect(child).toMatchObject({
      id: "btw",
      parentId: "main",
      anchor: { messageId: "a1", quote: "引用" },
      contextCount: 1,
      turns: 2,
    });
    expect((await store.load("btw"))?.messages).toHaveLength(3);
  });

  it("子会话按创建顺序排，再问一句不会让它换位置", async () => {
    const store = freshStore();
    await store.save(conversation("main", 1, [message("m1", "主会话")]));
    const child = (id: string, updatedAt: number) => ({
      id,
      updatedAt,
      parentId: "main",
      anchor: { messageId: "a1", quote: "引用" },
      messages: [message("m1", "主会话")],
    });
    await store.save(child("first", 2));
    await store.save(child("second", 3));

    await store.save(child("first", 9));

    expect((await store.children("main")).map((item) => item.id)).toEqual(["first", "second"]);
  });

  it("删主会话时子会话一起删掉，不留孤儿", async () => {
    const store = freshStore();
    await store.save(conversation("main", 1, [message("m1", "主会话")]));
    await store.save({
      id: "btw",
      updatedAt: 2,
      parentId: "main",
      anchor: { messageId: "a1", quote: "引用" },
      messages: [message("m1", "主会话")],
    });

    await store.remove("main");
    expect(await store.children("main")).toEqual([]);
    expect(await store.load("btw")).toBeUndefined();
  });
});
