// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  BACKEND_CONFIG,
  BACKEND_URL,
  type BackendConfig,
  backendFetch,
  backendUrl,
  checkHealth,
  getConfig,
} from "./backend";
import { clearSession, saveSession } from "./session";

afterEach(() => {
  clearSession(localStorage);
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("固定后端地址", () => {
  it("写死为线上地址，不读本地自定义连接", () => {
    expect(BACKEND_URL).toBe("https://yoswitassistant.mob-mob.com");
    expect(getConfig()).toBe(BACKEND_CONFIG);
    expect(getConfig()).toEqual({ baseUrl: BACKEND_URL });
    expect(localStorage.getItem("asktolearn.backend")).toBeNull();
    expect(backendUrl("/auth/captcha")).toBe(`${BACKEND_URL}/auth/captcha`);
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

  it("未登录时不带 Authorization", async () => {
    const { impl, calls } = fakeFetch();

    await backendFetch(() => BACKEND_CONFIG, impl)("/auth/captcha");

    expect(calls[0].url).toBe(`${BACKEND_URL}/auth/captcha`);
    expect(new Headers(calls[0].init.headers).has("Authorization")).toBe(false);
    expect(new Headers(calls[0].init.headers).has("X-Access-Token")).toBe(false);
  });

  it("登录后只把用户会话放进 Authorization", async () => {
    const { impl, calls } = fakeFetch();
    saveSession(localStorage, {
      token: "session-token",
      user: { email: "a@example.com", nickname: "A", avatar: "HumanFace.png" },
    });

    await backendFetch(() => BACKEND_CONFIG, impl)("/learning", {
      method: "GET",
      headers: { "Content-Type": "application/json" },
    });

    const headers = new Headers(calls[0].init.headers);
    expect(headers.get("Authorization")).toBe("Bearer session-token");
    expect(headers.get("X-Access-Token")).toBeNull();
    expect(headers.get("Content-Type")).toBe("application/json");
  });

  it("保留调用方已有的请求头并拒绝目录外地址", async () => {
    const { impl, calls } = fakeFetch();
    const fetcher = backendFetch(() => ({ baseUrl: "https://example.com/study" }), impl);

    await fetcher("/chat");
    expect(calls[0].url).toBe("https://example.com/study/chat");
    expect(() => fetcher("https://other.example/chat")).toThrow(TypeError);
    expect(() => fetcher("../chat")).toThrow(TypeError);
    expect(calls).toHaveLength(1);
  });

  it("会话请求返回 401 时清掉本地会话", async () => {
    saveSession(localStorage, {
      token: "expired",
      user: { email: "a@example.com", nickname: "A", avatar: "HumanFace.png" },
    });
    const fetcher = backendFetch(
      () => BACKEND_CONFIG,
      () => Promise.resolve(new Response("{}", { status: 401 })),
    );

    await fetcher("/learning");

    expect(localStorage.getItem("asktolearn.session")).toBeNull();
  });
});

describe("checkHealth", () => {
  const config: BackendConfig = { baseUrl: BACKEND_URL };

  it("按 /health 的状态码判断", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response("ok"))
        .mockResolvedValueOnce(new Response("", { status: 503 })),
    );

    expect(await checkHealth(config)).toBe(true);
    expect(await checkHealth(config)).toBe(false);
  });

  it("服务一直不回应时，超时就当作连不上", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted")));
          }),
      ),
    );

    const result = checkHealth(config);
    await vi.advanceTimersByTimeAsync(5_000);

    expect(await result).toBe(false);
  });

  it("调用方取消时立刻结束", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted")));
          }),
      ),
    );
    const controller = new AbortController();

    const result = checkHealth(config, controller.signal);
    controller.abort();

    expect(await result).toBe(false);
  });
});
