import type { UIMessage } from "ai";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";

import { type ChildAnchor, type StoredConversation, deriveTitle, openHistory } from "./history";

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

const FILE_ANCHOR: ChildAnchor & { kind: "file" } = {
  kind: "file",
  fileId: "0123456789abcdef",
  name: "真题.pdf",
};

/** 绕过 HistoryStore，直接看某条会话在库里存了哪些消息。 */
function storedMessageIds(db: IDBDatabase, id: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const request = db.transaction("contents").objectStore("contents").get(id);
    request.onsuccess = () => resolve((request.result.messages as UIMessage[]).map((m) => m.id));
    request.onerror = () => reject(request.error);
  });
}

function openRaw(factory: IDBFactory, name: string, version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, version);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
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
      createdAt: 10,
      parentId: undefined,
      anchor: undefined,
      turns: 2,
      contextCount: 0,
      messages,
    });
    expect(await store.load("missing")).toBeUndefined();
    expect(await store.has("c1")).toBe(true);
    expect(await store.has("missing")).toBe(false);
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
      parentId: "main",
      anchor: { kind: "message", messageId: "a1", quote: "这里有一段被引用的话" },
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
        title: "顺便问一句",
        updatedAt: 2,
        createdAt: 2,
        parentId: "main",
        anchor: { kind: "message", messageId: "a1", quote: "这里有一段被引用的话" },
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
      parentId: "main",
      anchor: { kind: "message", messageId: "a1", quote: "引用" },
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
      anchor: { kind: "message", messageId: "a1", quote: "引用" },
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
      anchor: { kind: "message", messageId: "a1", quote: "引用" } as const,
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
      anchor: { kind: "message", messageId: "a1", quote: "引用" },
      messages: [message("m1", "主会话")],
    });

    await store.remove("main");
    expect(await store.children("main")).toEqual([]);
    expect(await store.load("btw")).toBeUndefined();
  });

  it("子会话只存分叉之后的消息，读出来时前面接上父会话的前缀", async () => {
    const factory = new IDBFactory();
    const name = "prefix";
    const store = openHistory(factory, name);
    const parent = [message("m1", "主会话"), message("m2", "第二问"), message("m3", "第三问")];
    await store.save(conversation("main", 1, parent));
    await store.save({
      id: "btw",
      updatedAt: 2,
      parentId: "main",
      anchor: { kind: "message", messageId: "m2", quote: "引用" },
      contextCount: 2,
      messages: [...parent.slice(0, 2), message("b1", "子会话提问")],
    });

    const db = await openRaw(factory, name);
    expect(await storedMessageIds(db, "btw")).toEqual(["b1"]);
    db.close();

    const loaded = await store.load("btw");
    expect(loaded?.messages.map((m) => m.id)).toEqual(["m1", "m2", "b1"]);
    expect(loaded).toMatchObject({ contextCount: 2, turns: 1, title: "子会话提问" });
  });

  it("子会话的前缀对不上父会话时，保留完整消息，不丢数据", async () => {
    const store = freshStore();
    await store.save(conversation("main", 1, [message("m1", "主会话")]));
    // 父会话里没有这么多条（还没存下来）。
    await store.save({
      id: "short",
      updatedAt: 2,
      parentId: "main",
      anchor: { kind: "message", messageId: "m1", quote: "引用" },
      contextCount: 2,
      messages: [message("m1", "主会话"), message("x", "没存下来的"), message("b1", "提问")],
    });
    // 条数够但 id 不一致。
    await store.save({
      id: "other",
      updatedAt: 3,
      parentId: "main",
      anchor: { kind: "message", messageId: "m1", quote: "引用" },
      contextCount: 1,
      messages: [message("zzz", "别的"), message("b2", "提问")],
    });

    for (const [id, ids] of [
      ["short", ["m1", "x", "b1"]],
      ["other", ["zzz", "b2"]],
    ] as const) {
      const loaded = await store.load(id);
      expect(loaded?.contextCount).toBe(0);
      expect(loaded?.messages.map((m) => m.id)).toEqual(ids);
    }
  });

  it("文件子会话没有父会话：不进侧栏，按 fileId 找得回，别的文件找不到", async () => {
    const store = freshStore();
    await store.save(conversation("main", 1, [message("m1", "主会话")]));
    const ask = (id: string, updatedAt: number, anchor: ChildAnchor) => ({
      id,
      updatedAt,
      anchor,
      messages: [message(`q-${id}`, `关于${id}`)],
    });
    await store.save(ask("f2", 3, FILE_ANCHOR));
    await store.save(ask("f1", 2, FILE_ANCHOR));
    await store.save(ask("g1", 4, { ...FILE_ANCHOR, fileId: "ffffffffffffffff" }));

    expect((await store.list()).map((item) => item.id)).toEqual(["main"]);
    expect((await store.byFile(FILE_ANCHOR.fileId)).map((item) => item.id)).toEqual(["f1", "f2"]);
    expect(await store.byFile("0000000000000000")).toEqual([]);
    expect(await store.children("main")).toEqual([]);
    expect(await store.load("f1")).toMatchObject({
      contextCount: 0,
      anchor: FILE_ANCHOR,
      turns: 1,
    });
  });

  it("删主会话只删它的子会话，文件子会话和别的会话不受影响", async () => {
    const store = freshStore();
    await store.save(conversation("main", 1, [message("m1", "主会话")]));
    await store.save(conversation("other", 2, [message("o1", "别的会话")]));
    await store.save({
      id: "btw",
      updatedAt: 3,
      parentId: "main",
      anchor: { kind: "message", messageId: "m1", quote: "引用" },
      contextCount: 1,
      messages: [message("m1", "主会话"), message("b1", "提问")],
    });
    await store.save({ id: "file", updatedAt: 4, anchor: FILE_ANCHOR, messages: [message("f1", "文件")] });

    await store.remove("main");

    expect(await store.load("btw")).toBeUndefined();
    expect(await store.load("file")).toBeDefined();
    expect(await store.load("other")).toBeDefined();
  });
});

describe("升级到 v2", () => {
  /** 造一份 v1 的库：子会话完整复制了主会话的消息，锚点没有 kind。 */
  async function legacyDatabase(): Promise<{ factory: IDBFactory; name: string }> {
    const factory = new IDBFactory();
    const name = "legacy";
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(name, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("conversations", { keyPath: "id" }).createIndex("updatedAt", "updatedAt");
        request.result.createObjectStore("contents", { keyPath: "id" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const parent = [message("m1", "主会话"), message("m2", "第二问")];
    const meta = (id: string, extra: object) => ({ id, title: id, updatedAt: 5, createdAt: 5, ...extra });
    const transaction = db.transaction(["conversations", "contents"], "readwrite");
    const metas = transaction.objectStore("conversations");
    const contents = transaction.objectStore("contents");
    metas.put(meta("main", {}));
    contents.put({ id: "main", messages: [...parent, message("m3", "后来又问的")] });
    metas.put(meta("btw", { parentId: "main", anchor: { messageId: "m2", quote: "引用" }, turns: 1, contextCount: 2 }));
    contents.put({ id: "btw", messages: [...parent, message("b1", "子会话提问")] });
    metas.put(meta("lost", { parentId: "gone", anchor: { messageId: "m2", quote: "引用" }, turns: 1, contextCount: 2 }));
    contents.put({ id: "lost", messages: [...parent, message("b2", "父会话没了")] });
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
    return { factory, name };
  }

  it("子会话只留分叉之后的消息，读出来和升级前一样", async () => {
    const { factory, name } = await legacyDatabase();
    const store = openHistory(factory, name);

    const btw = await store.load("btw");
    expect(btw?.messages.map((m) => m.id)).toEqual(["m1", "m2", "b1"]);
    expect(btw).toMatchObject({
      parentId: "main",
      anchor: { kind: "message", messageId: "m2", quote: "引用" },
      contextCount: 2,
      turns: 1,
    });
    const db = await openRaw(factory, name);
    expect(await storedMessageIds(db, "btw")).toEqual(["b1"]);
    expect(await storedMessageIds(db, "main")).toEqual(["m1", "m2", "m3"]);
    db.close();
    expect((await store.list()).map((item) => item.id)).toEqual(["main"]);
  });

  it("父会话已经不在的子会话保留完整消息，上下文条数置 0", async () => {
    const { factory, name } = await legacyDatabase();
    const lost = await openHistory(factory, name).load("lost");

    expect(lost?.contextCount).toBe(0);
    expect(lost?.messages.map((m) => m.id)).toEqual(["m1", "m2", "b2"]);
  });
});

describe("学科 / 考点分组", () => {
  it("setGroup 写进元数据，列表带得出来，消息和标题不动", async () => {
    const store = freshStore();
    await store.save(conversation("c1", 10, [message("m1", "求这个极限")]));

    await store.setGroup("c1", { subject: "math2", topic: "极限" }, 1234);

    const [item] = await store.list();
    expect(item).toEqual({
      id: "c1",
      title: "求这个极限",
      updatedAt: 10,
      subject: "math2",
      topic: "极限",
      classifiedAt: 1234,
    });
    expect((await store.load("c1"))?.messages.map((m) => m.id)).toEqual(["m1"]);
  });

  it("setGroup 不动排序：旧会话分组后还在原来的位置", async () => {
    const store = freshStore();
    await store.save(conversation("c1", 1, [message("m1", "一")]));
    await store.save(conversation("c2", 2, [message("m2", "二")]));

    await store.setGroup("c1", { subject: "politics", topic: "马原" }, 99);

    expect((await store.list()).map((item) => [item.id, item.updatedAt, item.subject])).toEqual([
      ["c2", 2, undefined],
      ["c1", 1, "politics"],
    ]);
  });

  it("重复 save 保留已经分好的组（后面的保存不能把分类抹掉）", async () => {
    const store = freshStore();
    await store.save(conversation("c1", 1, [message("m1", "什么是极限？")]));
    await store.setGroup("c1", { subject: "math2", topic: "极限" });

    await store.save(
      conversation("c1", 50, [message("m1", "什么是极限？"), message("m2", "追问")]),
    );

    const [item] = await store.list();
    expect(item.subject).toBe("math2");
    expect(item.topic).toBe("极限");
    expect(item.classifiedAt).toBeTypeOf("number");
  });

  it("setGroup(null)：只记下\"试过了\"，学科和考点都清掉", async () => {
    const store = freshStore();
    await store.save(conversation("c1", 1, [message("m1", "随便聊聊")]));
    await store.setGroup("c1", { subject: "english2", topic: "阅读" });
    await store.setGroup("c1", null, 777);

    const [item] = await store.list();
    expect(item).toEqual({
      id: "c1",
      title: "随便聊聊",
      updatedAt: 1,
      classifiedAt: 777,
    });
    expect(await store.get("c1")).toMatchObject({ classifiedAt: 777 });
  });

  it("旧记录没有分组字段：读出来是 undefined，不会自己编一个", async () => {
    const store = freshStore();
    await store.save(conversation("c1", 1, [message("m1", "旧会话")]));

    const [item] = await store.list();
    expect(item.subject).toBeUndefined();
    expect(item.topic).toBeUndefined();
    expect(item.classifiedAt).toBeUndefined();
    expect((await store.get("c1"))?.subject).toBeUndefined();
    expect(await store.get("missing")).toBeUndefined();
  });

  it("setGroup 不影响别的会话，也不影响改名", async () => {
    const store = freshStore();
    await store.save(conversation("c1", 1, [message("m1", "一")]));
    await store.save(conversation("c2", 2, [message("m2", "二")]));
    await store.setGroup("c1", { subject: "cs408", topic: "线性表" });
    await store.setGroup("missing", { subject: "cs408", topic: "树" });
    await store.rename("c1", "链表专题");

    const items = await store.list();
    expect(items.map((item) => [item.id, item.title, item.subject])).toEqual([
      ["c2", "二", undefined],
      ["c1", "链表专题", "cs408"],
    ]);
  });
});

function assistantMessage(id: string, text: string): UIMessage {
  return { id, role: "assistant", parts: [{ type: "text", text }] };
}

describe("置顶", () => {
  it("置顶的排在最前，后置顶的在上，取消后回到按时间的位置", async () => {
    const store = freshStore();
    await store.save(conversation("a", 100, [message("a1", "甲")]));
    await store.save(conversation("b", 200, [message("b1", "乙")]));
    await store.save(conversation("c", 300, [message("c1", "丙")]));

    await store.setPinned("a", 10);
    await store.setPinned("b", 20);
    expect((await store.list()).map((item) => item.id)).toEqual(["b", "a", "c"]);
    expect((await store.list())[0].pinned).toBe(20);

    await store.setPinned("b", null);
    const list = await store.list();
    expect(list.map((item) => item.id)).toEqual(["a", "c", "b"]);
    expect(list.find((item) => item.id === "b")?.pinned).toBeUndefined();
  });

  it("分页时置顶项不重复也不丢", async () => {
    const store = freshStore();
    for (let index = 0; index < 5; index += 1) {
      await store.save(conversation(`c${index}`, 100 + index, [message(`m${index}`, "题")]));
    }
    await store.setPinned("c0", 1);
    await store.setPinned("c1", 2);

    const first = await store.list({ limit: 2 });
    const second = await store.list({ offset: 2, limit: 2 });
    const third = await store.list({ offset: 4, limit: 2 });
    const ids = [...first, ...second, ...third].map((item) => item.id);
    expect(ids).toEqual(["c1", "c0", "c4", "c3", "c2"]);
  });

  it("继续提问、重命名、分组都不会丢掉置顶，也不改排序时间", async () => {
    const store = freshStore();
    await store.save(conversation("a", 100, [message("a1", "甲")]));
    await store.setPinned("a", 5);
    await store.save(conversation("a", 400, [message("a1", "甲"), assistantMessage("a2", "答")]));
    await store.rename("a", "新名字");
    await store.setGroup("a", { subject: "math2", topic: "极限" }, 9);

    const [item] = await store.list();
    expect(item).toMatchObject({ id: "a", title: "新名字", pinned: 5, updatedAt: 400 });
  });
});

describe("搜索", () => {
  it("先标题、再正文，各自按最近更新排，正文命中带片段", async () => {
    const store = freshStore();
    await store.save(conversation("old", 100, [message("o1", "泰勒公式怎么展开")]));
    await store.save(
      conversation("mid", 200, [message("m1", "随便问问"), assistantMessage("m2", "这里用到泰勒公式的余项")]),
    );
    await store.save(conversation("new", 300, [message("n1", "复习泰勒公式")]));
    await store.rename("mid", "无关标题");

    const hits = await store.search("泰勒");
    expect(hits.map((hit) => hit.id)).toEqual(["new", "old", "mid"]);
    expect(hits[0].snippet).toBeUndefined();
    expect(hits[0].target).toEqual({ conversationId: "new", messageId: "n1" });
    expect(hits[2].target).toEqual({ conversationId: "mid", messageId: "m2" });
    expect(hits[2].snippet).toContain("泰勒公式的余项");
  });

  it("不区分大小写；空查询和没有命中返回空", async () => {
    const store = freshStore();
    await store.save(conversation("a", 1, [message("a1", "What is Taylor series")]));
    expect((await store.search("taylor")).map((hit) => hit.id)).toEqual(["a"]);
    expect(await store.search("   ")).toEqual([]);
    expect(await store.search("不存在的词")).toEqual([]);
  });

  it("子会话的命中算在主会话头上，文件子会话和子会话本身都不单独出现", async () => {
    const store = freshStore();
    await store.save(conversation("main", 100, [message("m1", "主线问题")]));
    await store.save({
      id: "child",
      updatedAt: 150,
      messages: [message("m1", "主线问题"), message("c1", "关于洛必达法则的追问")],
      parentId: "main",
      anchor: { kind: "message", messageId: "m1", quote: "x" },
      contextCount: 1,
    });
    await store.save({
      id: "file-child",
      updatedAt: 160,
      messages: [message("f1", "洛必达也在文件里出现")],
      anchor: FILE_ANCHOR,
      contextCount: 0,
    });

    const hits = await store.search("洛必达");
    expect(hits.map((hit) => hit.id)).toEqual(["main"]);
    expect(hits[0].target).toEqual({ conversationId: "child", messageId: "c1" });
    expect(hits[0].snippet).toContain("洛必达法则");
  });

  it("命中数有上限，已取消的搜索返回空", async () => {
    const store = freshStore();
    for (let index = 0; index < 6; index += 1) {
      await store.save(conversation(`c${index}`, index + 1, [message(`m${index}`, "关键词出现")]));
    }
    expect(await store.search("关键词", { limit: 3 })).toHaveLength(3);

    const controller = new AbortController();
    controller.abort();
    expect(await store.search("关键词", { signal: controller.signal })).toEqual([]);
  });

  it("置顶状态跟着命中一起返回", async () => {
    const store = freshStore();
    await store.save(conversation("a", 1, [message("a1", "极限")]));
    await store.setPinned("a", 3);
    expect((await store.search("极限"))[0].pinned).toBe(3);
  });
});
