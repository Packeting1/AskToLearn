import { afterEach, describe, expect, it, vi } from "vitest";

import {
  type BackendConfig,
  DEFAULT_BASE_URL,
  backendFetch,
  checkHealth,
  loadConfig,
  normalizeBaseUrl,
  saveConfig,
} from "./backend";

function memoryStorage(initial?: string) {
  let value = initial ?? null;
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next;
    },
  };
}

describe("normalizeBaseUrl", () => {
  it("去掉首尾空白和结尾斜杠", () => {
    expect(normalizeBaseUrl("  http://example.com:8000// ")).toBe("http://example.com:8000");
  });

  it("缺少协议时补 http://", () => {
    expect(normalizeBaseUrl("192.168.1.5:8000")).toBe("http://192.168.1.5:8000");
  });

  it("保留 https", () => {
    expect(normalizeBaseUrl("https://api.example.com")).toBe("https://api.example.com");
  });

  it("空输入回到默认地址", () => {
    expect(normalizeBaseUrl("   ")).toBe(DEFAULT_BASE_URL);
  });
});

describe("loadConfig / saveConfig", () => {
  it("没有存储内容时使用默认值", () => {
    expect(loadConfig(memoryStorage())).toEqual({ baseUrl: DEFAULT_BASE_URL, token: "" });
  });

  it("存储内容损坏时使用默认值", () => {
    expect(loadConfig(memoryStorage("{not json"))).toEqual({
      baseUrl: DEFAULT_BASE_URL,
      token: "",
    });
  });

  it("保存后能读回，并规范化地址和令牌", () => {
    const storage = memoryStorage();
    const saved = saveConfig(storage, { baseUrl: "10.0.0.2:9000/", token: " abc " });
    expect(saved).toEqual({ baseUrl: "http://10.0.0.2:9000", token: "abc" });
    expect(loadConfig(storage)).toEqual(saved);
  });
});

describe("backendFetch", () => {
  function fakeFetch() {
    const calls: { url: string; init: RequestInit }[] = [];
    const impl = (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      return Promise.resolve(new Response("ok"));
    };
    return { impl, calls };
  }

  it("把路径拼到后端地址上，并附带令牌", async () => {
    const { impl, calls } = fakeFetch();
    const config: BackendConfig = { baseUrl: "http://example.com:8000", token: "secret" };

    await backendFetch(() => config, impl)("/chat", { method: "POST", body: "{}" });

    expect(calls[0].url).toBe("http://example.com:8000/chat");
    expect(calls[0].init.method).toBe("POST");
    expect(new Headers(calls[0].init.headers).get("Authorization")).toBe("Bearer secret");
  });

  it("没有令牌时不加 Authorization", async () => {
    const { impl, calls } = fakeFetch();

    await backendFetch(() => ({ baseUrl: "http://x", token: "" }), impl)("/chat");

    expect(new Headers(calls[0].init.headers).has("Authorization")).toBe(false);
  });

  it("保留反向代理的路径前缀，并拒绝发送到配置目录以外", async () => {
    const { impl, calls } = fakeFetch();
    const fetcher = backendFetch(() => ({ baseUrl: "https://example.com/study", token: "t" }), impl);

    await fetcher("/chat");
    expect(calls[0].url).toBe("https://example.com/study/chat");
    expect(() => fetcher("https://other.example/chat")).toThrow(TypeError);
    expect(() => fetcher("../chat")).toThrow(TypeError);
    expect(calls).toHaveLength(1);
  });

  it("保留调用方已有的请求头", async () => {
    const { impl, calls } = fakeFetch();

    await backendFetch(() => ({ baseUrl: "http://x", token: "t" }), impl)("/chat", {
      headers: { "Content-Type": "application/json" },
    });

    expect(new Headers(calls[0].init.headers).get("Content-Type")).toBe("application/json");
  });

  it("每次请求都读取最新配置", async () => {
    const { impl, calls } = fakeFetch();
    let config: BackendConfig = { baseUrl: "http://a", token: "" };
    const fetcher = backendFetch(() => config, impl);

    await fetcher("/chat");
    config = { baseUrl: "http://b", token: "" };
    await fetcher("/chat");

    expect(calls.map((call) => call.url)).toEqual(["http://a/chat", "http://b/chat"]);
  });
});

describe("checkHealth", () => {
  const config: BackendConfig = { baseUrl: "http://x", token: "" };

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** 一直不回应，直到请求被取消。 */
  function hangingFetch() {
    return vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted")));
        }),
    );
  }

  it("按 /health 的状态码判断", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("ok")).mockResolvedValueOnce(new Response("", { status: 503 })));

    expect(await checkHealth(config)).toBe(true);
    expect(await checkHealth(config)).toBe(false);
  });

  it("服务一直不回应时，超时就当作连不上", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", hangingFetch());

    const result = checkHealth(config);
    await vi.advanceTimersByTimeAsync(5_000);

    expect(await result).toBe(false);
  });

  it("调用方取消时立刻结束", async () => {
    vi.stubGlobal("fetch", hangingFetch());
    const controller = new AbortController();

    const result = checkHealth(config, controller.signal);
    controller.abort();

    expect(await result).toBe(false);
  });
});
