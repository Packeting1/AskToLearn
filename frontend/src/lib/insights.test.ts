import { describe, expect, it } from "vitest";

import {
  accuracyOf,
  fetchAnalysis,
  fetchInsights,
  formatDuration,
  generateAnalysis,
  timezoneOffset,
} from "./insights";

function respond(body: BodyInit | null = null, init?: ResponseInit) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const request = (input: RequestInfo | URL, requestInit?: RequestInit) => {
    calls.push({ url: String(input), init: requestInit });
    return Promise.resolve(new Response(body, init));
  };
  return { request, calls };
}

describe("学习分析接口", () => {
  it("insights 带上按东为正的时区偏移", async () => {
    const { request, calls } = respond(JSON.stringify({ days: [] }));
    expect(timezoneOffset()).toBe(-new Date().getTimezoneOffset());
    await fetchInsights(undefined, request);
    expect(calls[0].url).toBe(`/learning/insights?tz=${-new Date().getTimezoneOffset()}`);
  });

  it("旧后端（404 / 记忆没开 501）返回 undefined，不报错", async () => {
    for (const status of [404, 501]) {
      const { request } = respond(JSON.stringify({ detail: "没有" }), { status });
      expect(await fetchInsights(undefined, request)).toBeUndefined();
      expect(await fetchAnalysis(undefined, request)).toBeUndefined();
    }
  });

  it("没有分析时返回 null", async () => {
    const { request } = respond(JSON.stringify({ analysis: null }));
    expect(await fetchAnalysis(undefined, request)).toBeNull();
  });

  it("生成分析用 POST；失败时按状态给人话", async () => {
    const body = { analysis: { text: "还行", created_at: "2026-12-02T06:00:00Z" } };
    const ok = respond(JSON.stringify(body));
    expect(await generateAnalysis(ok.request)).toEqual(body.analysis);
    expect(ok.calls[0].init?.method).toBe("POST");

    const busy = respond(JSON.stringify({ detail: "太频繁" }), { status: 429 });
    await expect(generateAnalysis(busy.request)).rejects.toThrow("刚分析过");

    const empty = respond(JSON.stringify({ detail: "没有数据" }), { status: 409 });
    await expect(generateAnalysis(empty.request)).rejects.toThrow("还没有足够的数据");

    const down = respond(JSON.stringify({ detail: "模型超时" }), { status: 503 });
    await expect(generateAnalysis(down.request)).rejects.toThrow("没空分析");

    const old = respond(JSON.stringify({ detail: "not found" }), { status: 404 });
    await expect(generateAnalysis(old.request)).rejects.toThrow("不支持学习分析");

    const broken = respond(JSON.stringify({ detail: "内部错误" }), { status: 500 });
    await expect(generateAnalysis(broken.request)).rejects.toThrow("内部错误");
  });

  it("POST 没带正文时回读最近一份", async () => {
    const calls: string[] = [];
    const request = async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)}`);
      if (init?.method === "POST") return new Response("{}");
      return Response.json({ analysis: { text: "读回来的", created_at: "x" } });
    };
    expect((await generateAnalysis(request)).text).toBe("读回来的");
    expect(calls).toEqual(["POST /learning/analysis", "GET /learning/analysis"]);
  });

  it("正确率和用时按人看得懂的方式算", () => {
    expect(accuracyOf(0, 0)).toBeNull();
    expect(accuracyOf(6, 9)).toBe(67);
    expect(formatDuration(null)).toBe("—");
    expect(formatDuration(0)).toBe("—");
    expect(formatDuration(45_000)).toBe("45 秒");
    expect(formatDuration(120_000)).toBe("2 分 0 秒");
  });
});
