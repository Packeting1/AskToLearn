import { describe, expect, it } from "vitest";

import { AssetCache } from "./bankAssets";

function fakeCache(limit = 2) {
  const loaded: string[] = [];
  const revoked: string[] = [];
  let made = 0;
  const cache = new AssetCache(
    (path) => {
      loaded.push(path);
      return Promise.resolve(new Blob([path]));
    },
    limit,
    () => `blob:${made++}`,
    (url) => revoked.push(url),
  );
  return { cache, loaded, revoked };
}

describe("AssetCache", () => {
  it("同一个路径只取一次，交出去的是同一个地址", async () => {
    const { cache, loaded } = fakeCache();
    const [first, second] = await Promise.all([cache.acquire("a.png"), cache.acquire("a.png")]);
    expect(first).toBe("blob:0");
    expect(second).toBe("blob:0");
    expect(loaded).toEqual(["a.png"]);
    expect(cache.size).toBe(1);
  });

  it("正在显示的不换出；松开引用后才按最久没用淘汰并 revoke", async () => {
    const { cache, revoked } = fakeCache(2);
    await cache.acquire("a");
    await cache.acquire("b");
    await cache.acquire("c");
    expect(cache.size).toBe(3);

    cache.release("a");
    expect(cache.size).toBe(2);
    expect(revoked).toEqual(["blob:0"]);

    // 缓存已经回到上限以内，再松开引用不会继续清；下一次取图才挤掉最久没用的那张。
    cache.release("b");
    expect(revoked).toEqual(["blob:0"]);
    await cache.acquire("d");
    expect(cache.size).toBe(2);
    expect(revoked).toEqual(["blob:0", "blob:1"]);
    cache.release("c");
  });

  it("取失败的不留在缓存里，下次还会再试", async () => {
    let fail = true;
    const cache = new AssetCache(
      () => (fail ? Promise.reject(new Error("404")) : Promise.resolve(new Blob(["ok"]))),
      5,
      () => "blob:ok",
    );
    await expect(cache.acquire("x")).rejects.toThrow("404");
    expect(cache.size).toBe(0);
    fail = false;
    await expect(cache.acquire("x")).resolves.toBe("blob:ok");
  });
});
