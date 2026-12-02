import { describe, expect, it, vi } from "vitest";

import { ReadCache, scopedKey } from "./bankCache";

/** 用可控的时钟测过期：`ttl` 是毫秒。 */
function cacheAt(ttl = 1000) {
  const state = { clock: 0 };
  const cache = new ReadCache(ttl, () => state.clock);
  return { cache, state };
}

describe("题库只读缓存", () => {
  it("缓存 key 按后端地址和令牌隔离", () => {
    expect(scopedKey("http://a", "t1", "papers:all")).not.toBe(
      scopedKey("http://b", "t1", "papers:all"),
    );
    expect(scopedKey("http://a", "t1", "papers:all")).not.toBe(
      scopedKey("http://a", "t2", "papers:all"),
    );
    expect(scopedKey("http://a", "t1", "papers:all")).toBe(
      scopedKey("http://a", "t1", "papers:all"),
    );
  });

  it("同一个 key 在 TTL 内只取一次", async () => {
    const { cache, state } = cacheAt();
    const load = vi.fn(async () => "v");

    expect(await cache.get("papers:all", load)).toBe("v");
    state.clock = 999;
    expect(await cache.get("papers:all", load)).toBe("v");

    expect(load).toHaveBeenCalledTimes(1);
    expect(cache.size).toBe(1);
  });

  it("不同的 key 各取各的", async () => {
    const { cache } = cacheAt();
    const load = vi.fn(async (value: string) => value);

    expect(await cache.get("topics:politics", () => load("politics"))).toBe("politics");
    expect(await cache.get("topics:cs408", () => load("cs408"))).toBe("cs408");
    expect(await cache.get("topics:politics", () => load("other"))).toBe("politics");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("过了 TTL 重新取，并换成新值", async () => {
    const { cache, state } = cacheAt(1000);
    let round = 0;
    const load = vi.fn(async () => `第 ${round++} 次`);

    expect(await cache.get("stats:politics:year", load)).toBe("第 0 次");
    state.clock = 1000;
    expect(await cache.get("stats:politics:year", load)).toBe("第 1 次");

    expect(load).toHaveBeenCalledTimes(2);
  });

  it("同时要同一个 key 只发一次请求，两个调用都拿到结果", async () => {
    const { cache } = cacheAt();
    let release: (value: string) => void = () => undefined;
    const load = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          release = resolve;
        }),
    );

    const first = cache.get("question:q1", load);
    const second = cache.get("question:q1", load);
    expect(load).toHaveBeenCalledTimes(1);

    release("题目");
    expect(await Promise.all([first, second])).toEqual(["题目", "题目"]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("失败不缓存：下一次调用重新取，旧值还能 peek 到", async () => {
    const { cache, state } = cacheAt(1000);
    await cache.get("paper:p1", async () => "旧值");
    state.clock = 2000;

    await expect(
      cache.get("paper:p1", async () => {
        throw new Error("后端没起来");
      }),
    ).rejects.toThrow("后端没起来");

    expect(cache.peek("paper:p1")).toBe("旧值");
    expect(await cache.get("paper:p1", async () => "新值")).toBe("新值");
    expect(cache.peek("paper:p1")).toBe("新值");
  });

  it("clear 之后所有 key 都重新取", async () => {
    const { cache } = cacheAt();
    const load = vi.fn(async () => "v");
    await cache.get("papers:all", load);
    await cache.get("topics:politics", load);

    cache.clear();

    expect(cache.size).toBe(0);
    expect(cache.peek("papers:all")).toBeUndefined();
    await cache.get("papers:all", load);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("delete 只清掉一个 key", async () => {
    const { cache } = cacheAt();
    const load = vi.fn(async () => "v");
    await cache.get("papers:all", load);
    await cache.get("topics:politics", load);

    expect(cache.delete("papers:all")).toBe(true);
    expect(cache.delete("papers:all")).toBe(false);
    await cache.get("topics:politics", load);

    expect(load).toHaveBeenCalledTimes(2);
  });
});
