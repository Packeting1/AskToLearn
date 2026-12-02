import { afterEach, describe, expect, it, vi } from "vitest";

import { backendFetch } from "./backend";
import {
  CLASSIFY_TIMEOUT_MS,
  TOPIC_MAX_CHARS,
  classifyConversation,
  normalizeClassify,
  subjectOf,
} from "./classify";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const GOOD = { subject: "math2", topic: "极限", confidence: 0.82, source: "ai" };

afterEach(() => {
  vi.useRealTimers();
});

describe("classifyConversation 的请求", () => {
  it("POST /classify，带访问令牌和第一条问题（标题可选）", async () => {
    const fetchImpl = vi.fn(async () => json(GOOD));
    const request = backendFetch(() => ({ baseUrl: "https://example.test", token: "tok" }), fetchImpl);

    const result = await classifyConversation({ text: "  求这个极限  ", title: " 极限题 " }, request);

    expect(result).toEqual({ subject: "math2", topic: "极限", confidence: 0.82, source: "ai" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toBe("https://example.test/classify");
    expect(init.method).toBe("POST");
    expect(init.headers).toBeInstanceOf(Headers);
    expect((init.headers as Headers).get("Authorization")).toBe("Bearer tok");
    expect((init.headers as Headers).get("Content-Type")).toBe("application/json");
    expect(JSON.parse(String(init.body))).toEqual({ text: "求这个极限", title: "极限题" });
  });

  it("没有标题时请求体不带 title；文本截到 2000 字", async () => {
    const fetchImpl = vi.fn(async () => json(GOOD));
    await classifyConversation({ text: "长".repeat(3000) }, fetchImpl);

    const body = JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(Object.prototype.hasOwnProperty.call(body, "title")).toBe(false);
    expect(body.text).toHaveLength(2000);
  });

  it("空白文本不发请求，直接返回 null", async () => {
    const fetchImpl = vi.fn(async () => json(GOOD));
    await expect(classifyConversation({ text: "   " }, fetchImpl)).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("classifyConversation 的降级", () => {
  it("404 / 501 / 500 都返回 null，不抛", async () => {
    for (const status of [404, 501, 500]) {
      const request = vi.fn(async () => new Response("nope", { status }));
      await expect(classifyConversation({ text: "极限" }, request)).resolves.toBeNull();
    }
  });

  it("断网 / 请求直接抛错也返回 null", async () => {
    const request = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(classifyConversation({ text: "极限" }, request)).resolves.toBeNull();
  });

  it("结构不合法（学科不认识、other、不是 JSON、是数组）都返回 null", async () => {
    const bodies: unknown[] = [
      { subject: "chemistry", topic: "有机" },
      { subject: "other", topic: "杂题" },
      { subject: 3 },
      { topic: "没有学科" },
      ["math2"],
      null,
    ];
    for (const body of bodies) {
      const request = vi.fn(async () => json(body));
      await expect(classifyConversation({ text: "极限" }, request)).resolves.toBeNull();
    }

    const notJson = vi.fn(async () => new Response("<html>oops</html>", { status: 200 }));
    await expect(classifyConversation({ text: "极限" }, notJson)).resolves.toBeNull();
  });

  it("超时（10 秒）返回 null，不挂着", async () => {
    vi.useFakeTimers();
    const request = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );

    const pending = classifyConversation({ text: "极限" }, request);
    await vi.advanceTimersByTimeAsync(CLASSIFY_TIMEOUT_MS);
    await expect(pending).resolves.toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("normalizeClassify / subjectOf", () => {
  it("学科映射：四个学科原样返回，other 和其它值都是 null", () => {
    expect(subjectOf("politics")).toBe("politics");
    expect(subjectOf("math2")).toBe("math2");
    expect(subjectOf("english2")).toBe("english2");
    expect(subjectOf("cs408")).toBe("cs408");
    expect(subjectOf("other")).toBeNull();
    expect(subjectOf("")).toBeNull();
    expect(subjectOf(undefined)).toBeNull();
  });

  it("考点去空白、限长，置信度夹到 0–1，source 只认 ai", () => {
    const result = normalizeClassify({
      subject: "cs408",
      topic: `  ${"线".repeat(TOPIC_MAX_CHARS + 10)}  `,
      confidence: 7,
      source: "ai",
    });
    expect(result).not.toBeNull();
    expect(result?.topic).toHaveLength(TOPIC_MAX_CHARS);
    expect(result?.confidence).toBe(1);
    expect(result?.source).toBe("ai");

    const weird = normalizeClassify({ subject: "politics", confidence: -3, source: "magic" });
    expect(weird).toEqual({ subject: "politics", topic: "", confidence: 0, source: "heuristic" });
  });
});
