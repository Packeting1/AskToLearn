import { IDBFactory } from "fake-indexeddb";
import { expect, it } from "vitest";
import { openReadingLibrary } from "./readingLibrary";

it("首尾相同、仅中间有改动的讲义分开保存", async () => {
  const db = await openReadingLibrary(new IDBFactory());
  const data = new Uint8Array(300000);
  const first = await db.add(new File([data], "a.pdf"));
  data[150000] = 18;
  const second = await db.add(new File([data], "a.pdf"));
  expect(second.id).not.toEqual(first.id);
  expect(second.id.split(".")[0]).toBe(first.id.split(".")[0]);
  expect(await db.list()).toHaveLength(2);
});

it("重开后可取回文件，改名重复导入保留置顶与页码，移除时清掉文件", async () => {
  const factory = new IDBFactory();
  const db = await openReadingLibrary(factory);
  const item = await db.add(new File(["test"], "题.pdf"), 1);
  await db.opened(item.id, 2);
  await db.pin(item.id, true);
  await db.position(item.id, { kind: "pdf", page: 4 });
  const next = await openReadingLibrary(factory);
  const again = await next.add(new File(["test"], "test.pdf"));
  expect(again).toEqual({ ...item, openedAt: 2, pinned: true, position: { kind: "pdf", page: 4 } });
  expect(await next.list()).toEqual([again]);
  expect(await (await next.read(item))?.text()).toBe("test");
  await db.remove(item.id);
  expect(await next.get(item.id)).toBeUndefined();
  expect(await next.read(item)).toBeUndefined();
});

it("空文件和不支持的格式不会占用资料库，Word 可记住阅读比例", async () => {
  const db = await openReadingLibrary(new IDBFactory());
  await expect(db.add(new File([], "a.pdf"))).rejects.toThrow();
  await expect(db.add(new File(["old"], "a.doc"))).rejects.toThrow();
  const item = await db.add(new File(["word"], "a.docx"));
  await db.position(item.id, { kind: "word", progress: 0.54 });
  expect(await db.list()).toEqual([{ ...item, position: { kind: "word", progress: 0.54 } }]);
});
