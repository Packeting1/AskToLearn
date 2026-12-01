import { describe, expect, it } from "vitest";

import {
  type BackendConfig,
  DEFAULT_BASE_URL,
  backendFetch,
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
