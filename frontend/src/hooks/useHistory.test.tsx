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

function answer(id: string, text: string): UIMessage {
  return { id, role: "assistant", parts: [{ type: "text", text, state: "done" }] };
}

/** 一问一答：保存时会触发一次后台分类。 */
function exchange(question: string, reply = "讲讲看"): UIMessage[] {
  return [message(`${question}-q`, question), answer(`${question}-a`, reply)];
}

const roots: { unmount: () => void }[] = [];

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
});

afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()));
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** 挂一个只暴露 useHistory 返回值的组件，等它第一次读完列表再返回。 */
async function mount(options: Parameters<typeof useHistory>[0] = {}): Promise<{
  current: () => History;
  unmount: () => void;
}> {
  let latest: History | undefined;
  function Probe() {
    latest = useHistory(options);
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
    unmount: () => {
      roots.splice(roots.indexOf(root), 1);
      act(() => root.unmount());
    },
  };
}

/** 让后台的分类请求、写库、setState 都跑完。 */
async function settle(times = 6): Promise<void> {
  for (let index = 0; index < times; index++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

describe("useHistory", () => {
  it("第一次读完列表后 loaded 为 true", async () => {
    const history = await mount();
    await waitFor(() => history.current().loaded);
    expect(history.current().loaded).toBe(true);
  });

  it("本地存储读不出来时 loaded 也会置真，列表显示为空", async () => {
    const request = {
      error: new Error("no storage"),
      onupgradeneeded: null as null | (() => void),
      onsuccess: null as null | (() => void),
      onerror: null as null | (() => void),
      transaction: null,
      result: undefined,
    };
    vi.stubGlobal("indexedDB", {
      open: () => {
        queueMicrotask(() => request.onerror?.());
        return request;
      },
    } as unknown as IDBFactory);

    const history = await mount();
    await waitFor(() => history.current().loaded);
    expect(history.current().items).toEqual([]);
  });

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

/** 等一会儿（真实计时器）：补分类的定时器是 800ms，这里要跨过去。 */
async function wait(ms: number): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

/** 轮询等一个条件成立（列表读回来、后台分类写回来都不用猜多久）。 */
async function waitFor(check: () => boolean, timeout = 5000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (check()) return;
    await wait(50);
  }
  throw new Error("超时：条件一直没有成立");
}

const MATH = { subject: "math2" as const, topic: "极限", confidence: 0.9, source: "ai" as const };

describe("useHistory 的后台分类", () => {
  it("第一次助手回答保存后问一次 /classify，并局部写回列表", async () => {
    const classify = vi.fn(async () => MATH);
    const history = await mount({ classify });

    await act(() => history.current().save("c1", exchange("什么是极限？")));
    await settle();

    expect(classify).toHaveBeenCalledTimes(1);
    expect(classify).toHaveBeenCalledWith({ text: "什么是极限？", title: "什么是极限？" });
    expect(history.current().items[0]).toMatchObject({
      id: "c1",
      subject: "math2",
      topic: "极限",
    });
    expect(history.current().items[0].classifiedAt).toBeTypeOf("number");
  });

  it("同一条会话再保存不重复问，分类也不会被抹掉", async () => {
    const classify = vi.fn(async () => MATH);
    const history = await mount({ classify });

    await act(() => history.current().save("c1", exchange("什么是极限？")));
    await settle();
    await act(() =>
      history.current().save("c1", [...exchange("什么是极限？"), message("m2", "再问一句")]),
    );
    await settle();

    expect(classify).toHaveBeenCalledTimes(1);
    expect(history.current().items[0]).toMatchObject({ subject: "math2", topic: "极限" });
  });

  it("分类失败静默：列表照常、不抛、这一次打开里不反复试", async () => {
    const classify = vi.fn(async () => null);
    const history = await mount({ classify });

    await act(() => history.current().save("c1", exchange("随便聊聊")));
    await settle();
    await settle();

    expect(history.current().items.map((item) => item.id)).toEqual(["c1"]);
    expect(history.current().items[0].subject).toBeUndefined();
    // 失败后退避，不再打模型；下一次打开应用才会再试（见下一条）。
    expect(classify).toHaveBeenCalledTimes(1);
  });

  it("已经分好的会话，下一次打开不再问", async () => {
    const first = vi.fn(async () => MATH);
    const history = await mount({ classify: first });
    await act(() => history.current().save("c1", exchange("什么是极限？")));
    await settle();
    history.unmount();

    const second = vi.fn(async () => MATH);
    const reopened = await mount({ classify: second });
    await waitFor(() => reopened.current().items.length === 1);
    await wait(300);

    expect(second).not.toHaveBeenCalled();
    expect(reopened.current().items[0]).toMatchObject({ subject: "math2", topic: "极限" });
  });

  it("打开时补分类：一次一个、按最近更新排，加载出来的旧会话也会补上", async () => {
    // 先用"不分类"的一次打开攒下两条旧会话（前一次运行留下的）。
    const seed = await mount();
    await act(() => seed.current().save("old", exchange("旧问题")));
    await wait(5);
    await act(() => seed.current().save("new", exchange("新问题")));
    seed.unmount();

    const classify = vi.fn(async (input: { text: string; title?: string }) => ({
      subject: "cs408" as const,
      // 考点就用问题原文，测试里一眼能看出是哪一条被分的。
      topic: input.text,
      confidence: 1,
      source: "heuristic" as const,
    }));
    const history = await mount({ classify });

    // 一次只跑一个，先是最近更新的那条。
    await waitFor(() => classify.mock.calls.length === 1);
    expect(classify.mock.calls[0][0]).toMatchObject({ text: "新问题" });

    await waitFor(() => history.current().items.every((item) => item.subject === "cs408"));
    expect(classify.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(classify.mock.calls[1][0]).toMatchObject({ text: "旧问题" });
    expect(history.current().items.map((item) => item.subject)).toEqual(["cs408", "cs408"]);
  });

  it("子会话不分类（子会话不进侧栏分组）", async () => {
    const classify = vi.fn(async () => MATH);
    const history = await mount({ classify });

    await act(() => history.current().save("main", exchange("主会话问题")));
    await settle();
    const afterMain = classify.mock.calls.length;

    await act(() =>
      history.current().saveChild("btw", exchange("顺便问一句"), {
        parentId: "main",
        anchor: { kind: "message", messageId: "m2", quote: "引用" },
        contextCount: 0,
      }),
    );
    await settle();

    expect(classify.mock.calls.length).toBe(afterMain);
    expect(history.current().items.map((item) => item.id)).toEqual(["main"]);
  });

  it("没传 classify 时完全不开分组，一个请求都不发", async () => {
    const fetchSpy = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchSpy);
    const history = await mount();

    await act(() => history.current().save("c1", exchange("什么是极限？")));
    await waitFor(() => history.current().items.length === 1);
    await wait(300);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(history.current().items[0].subject).toBeUndefined();
  });
});
