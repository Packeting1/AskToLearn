import { afterEach, describe, expect, it, vi } from "vitest";

import { clientContext, createTransport, localIso, thinkingOptions } from "./chat";

describe("thinkingOptions", () => {
  it("选好档位、后端也支持时带上 thinking", () => {
    expect(thinkingOptions("max", true)).toEqual({ body: { thinking: "max" } });
    expect(thinkingOptions("off", true)).toEqual({ body: { thinking: "off" } });
  });

  it("默认档位或后端不支持时不带字段", () => {
    expect(thinkingOptions("default", true)).toBeUndefined();
    expect(thinkingOptions("max", false)).toBeUndefined();
  });
});

describe("localIso", () => {
  it("带本地时区偏移，不是 UTC 的 Z", () => {
    const iso = localIso(new Date(2026, 11, 1, 9, 5, 7));
    expect(iso).toMatch(/^2026-12-01T09:05:07[+-]\d{2}:\d{2}$/);
    const offset = -new Date(2026, 11, 1, 9, 5, 7).getTimezoneOffset();
    const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0");
    expect(iso.endsWith(`${offset >= 0 ? "+" : "-"}${hours}:${String(Math.abs(offset) % 60).padStart(2, "0")}`)).toBe(true);
    expect(new Date(iso).getTime()).toBe(new Date(2026, 11, 1, 9, 5, 7).getTime());
  });
});

describe("clientContext", () => {
  const now = new Date(2026, 11, 1, 20, 0, 0);

  it("画板有笔迹才带，文件带文件名，时间总是有", () => {
    const context = clientContext(
      { board: { strokes: 12, updatedAt: Date.UTC(2026, 11, 1, 11, 55) }, file: { name: "真题.pdf" } },
      now,
    );
    expect(context).toEqual({
      board: { strokes: 12, updated_at: "2026-12-01T11:55:00.000Z" },
      file: { name: "真题.pdf" },
      local_time: localIso(now),
    });
  });

  it("细度只在速览和详解时带，标准不带", () => {
    expect(clientContext({ detail: "brief" }, now).detail).toBe("brief");
    expect(clientContext({ detail: "deep" }, now).detail).toBe("deep");
    expect(clientContext({ detail: "standard" }, now)).not.toHaveProperty("detail");
    expect(clientContext({}, now)).not.toHaveProperty("detail");
  });

  it("画板没笔迹或没有画板、没开文件：对应项是 null", () => {
    expect(clientContext({ board: { strokes: 0, updatedAt: 1 } }, now)).toMatchObject({
      board: null,
      file: null,
    });
    expect(clientContext({}, now)).toMatchObject({ board: null, file: null });
  });

  it("带上当前界面和学习摘要；没传的字段不出现", () => {
    const context = clientContext(
      {
        view: { screen: "bank", tab: "exam", question_id: "q1" },
        learning: { due_count: 12, today_done: 1, today_total: 3, overdue: 2, exam_days_left: 9 },
      },
      now,
    );
    expect(context.view).toEqual({ screen: "bank", tab: "exam", question_id: "q1" });
    expect(context.learning).toEqual({
      due_count: 12,
      today_done: 1,
      today_total: 3,
      overdue: 2,
      exam_days_left: 9,
      weak_topics: undefined,
    });
    expect(context).not.toHaveProperty("quiz");
    expect(context).not.toHaveProperty("selection");
  });

  it("超长选中文字截到 200 字，空白选中不发送", () => {
    const long = "字".repeat(260);
    expect(clientContext({ selection: { text: long, source: "chat" } }, now).selection?.text).toHaveLength(200);
    expect(clientContext({ selection: { text: "   ", source: "chat" } }, now)).not.toHaveProperty("selection");
  });

  it("薄弱考点最多 5 个，负数学摘要夹回 0", () => {
    const learning = clientContext(
      {
        learning: {
          weak_topics: ["一", "二", "三", "四", "五", "六"],
          due_count: -3,
          overdue: -1,
        },
      },
      now,
    ).learning;
    expect(learning?.weak_topics).toEqual(["一", "二", "三", "四", "五"]);
    expect(learning?.due_count).toBe(0);
    expect(learning?.overdue).toBe(0);
  });
});

describe("createTransport", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("每次请求都现取 client_context，并保留默认的 id、messages、trigger 和额外字段", async () => {
    const fetchMock = vi.fn(async () => new Response("data: [DONE]\n\n", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    let context = clientContext({}, new Date(2026, 0, 1));
    const transport = createTransport(() => context);
    const messages = [{ id: "u1", role: "user" as const, parts: [{ type: "text" as const, text: "问" }] }];

    await transport.sendMessages({
      chatId: "c1",
      messages,
      trigger: "submit-message",
      messageId: undefined,
      abortSignal: undefined,
      body: { thinking: "max" },
    });
    context = clientContext({ file: { name: "a.pdf" } }, new Date(2026, 0, 2));
    await transport.sendMessages({
      chatId: "c1",
      messages,
      trigger: "submit-message",
      messageId: "m1",
      abortSignal: undefined,
    });

    const bodies = (fetchMock.mock.calls as unknown as [string, RequestInit][]).map(
      ([, init]) => JSON.parse(String(init.body)) as Record<string, unknown>,
    );
    expect(bodies[0]).toMatchObject({
      id: "c1",
      trigger: "submit-message",
      thinking: "max",
      messages,
      client_context: { board: null, file: null },
    });
    expect(bodies[1]).toMatchObject({ messageId: "m1", client_context: { file: { name: "a.pdf" } } });
    expect(bodies[1]).not.toHaveProperty("thinking");
  });

  it("没有环境（getContext 返回 undefined）时不带这个字段", async () => {
    const fetchMock = vi.fn(async () => new Response("data: [DONE]\n\n", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await createTransport(() => undefined).sendMessages({
      chatId: "c1",
      messages: [],
      trigger: "submit-message",
      messageId: undefined,
      abortSignal: undefined,
    });
    const [, init] = (fetchMock.mock.calls as unknown as [string, RequestInit][])[0];
    expect(JSON.parse(String(init.body))).not.toHaveProperty("client_context");
  });
});
