// @vitest-environment happy-dom
import type { UIMessage } from "ai";
import { IDBFactory } from "fake-indexeddb";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useHistory } from "./useHistory";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

type History = ReturnType<typeof useHistory>;

function message(id: string, text: string): UIMessage {
  return { id, role: "user", parts: [{ type: "text", text }] };
}

const roots: { unmount: () => void }[] = [];

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
});

afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()));
  vi.unstubAllGlobals();
});

/** 挂一个只暴露 useHistory 返回值的组件，等它第一次读完列表再返回。 */
async function mount(): Promise<{ current: () => History }> {
  let latest: History | undefined;
  function Probe() {
    latest = useHistory();
    return null;
  }
  const root = createRoot(document.createElement("div"));
  roots.push(root);
  await act(async () => root.render(<Probe />));
  return {
    current: () => {
      if (!latest) throw new Error("hook 还没渲染");
      return latest;
    },
  };
}

describe("useHistory", () => {
  it("保存后出现在列表里，空会话不落库", async () => {
    const history = await mount();
    await act(() => history.current().save("empty", []));
    await act(() => history.current().save("c1", [message("m1", "什么是极限？")]));

    expect(history.current().items.map((item) => [item.id, item.title])).toEqual([
      ["c1", "什么是极限？"],
    ]);
    expect((await history.current().load("c1"))?.messages).toHaveLength(1);
    expect(await history.current().load("empty")).toBeUndefined();
  });

  it("重命名后标题保留，删除后列表和内容都没了", async () => {
    const history = await mount();
    await act(() => history.current().save("c1", [message("m1", "第一问")]));
    await act(() => history.current().rename("c1", "  极限专题  "));
    await act(() => history.current().rename("c1", "   "));
    expect(history.current().items[0].title).toBe("极限专题");

    await act(() => history.current().remove("c1"));
    expect(history.current().items).toEqual([]);
    expect(await history.current().load("c1")).toBeUndefined();
  });

  it("列表分页：先一页，再取下一页", async () => {
    const history = await mount();
    for (let index = 1; index <= 22; index++) {
      await act(() => history.current().save(`c${index}`, [message(`m${index}`, `第 ${index} 条`)]));
    }
    expect(history.current().items).toHaveLength(20);
    expect(history.current().hasMore).toBe(true);

    await act(() => history.current().loadMore());
    expect(history.current().items).toHaveLength(22);
    expect(history.current().hasMore).toBe(false);
  });

  it("子会话：按主会话和文件查得到，不进列表，读出来带上父会话的前缀", async () => {
    const history = await mount();
    const parent = [message("m1", "主会话"), message("m2", "第二问")];
    await act(() => history.current().save("main", parent));
    await act(() =>
      history.current().saveChild("btw", [...parent, message("b1", "顺便问")], {
        parentId: "main",
        anchor: { kind: "message", messageId: "m2", quote: "引用" },
        contextCount: 2,
      }),
    );
    await act(() =>
      history.current().saveChild("file", [message("f1", "文件里的问题")], {
        anchor: { kind: "file", fileId: "0123456789abcdef", name: "真题.pdf" },
        contextCount: 0,
      }),
    );

    expect(history.current().items.map((item) => item.id)).toEqual(["main"]);
    expect((await history.current().children("main")).map((item) => item.id)).toEqual(["btw"]);
    expect((await history.current().byFile("0123456789abcdef")).map((item) => item.id)).toEqual([
      "file",
    ]);
    expect((await history.current().load("btw"))?.messages.map((m) => m.id)).toEqual([
      "m1",
      "m2",
      "b1",
    ]);
  });

  it("删主会话时带走它的子会话，文件子会话留着", async () => {
    const history = await mount();
    await act(() => history.current().save("main", [message("m1", "主会话")]));
    await act(() =>
      history.current().saveChild("btw", [message("m1", "主会话"), message("b1", "顺便问")], {
        parentId: "main",
        anchor: { kind: "message", messageId: "m1", quote: "引用" },
        contextCount: 1,
      }),
    );
    await act(() =>
      history.current().saveChild("file", [message("f1", "文件里的问题")], {
        anchor: { kind: "file", fileId: "0123456789abcdef", name: "真题.pdf" },
        contextCount: 0,
      }),
    );

    await act(() => history.current().remove("main"));

    expect(await history.current().children("main")).toEqual([]);
    expect(await history.current().load("btw")).toBeUndefined();
    expect(await history.current().load("file")).toBeDefined();
  });

  it("清空删掉全部会话", async () => {
    const history = await mount();
    await act(() => history.current().save("c1", [message("m1", "一")]));
    await act(() => history.current().clear());

    expect(history.current().items).toEqual([]);
    expect(history.current().hasMore).toBe(false);
    expect(await history.current().load("c1")).toBeUndefined();
  });
});
