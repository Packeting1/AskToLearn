// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useBankAssets } from "./useBankAssets";
import { AssetCache } from "../lib/bankAssets";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function Probe({ paths, cache }: { paths: string[]; cache: AssetCache }) {
  const urls = useBankAssets(paths, cache);
  return (
    <span>
      {paths.map((path) => `${path}=${urls[path] === undefined ? "…" : (urls[path] ?? "失败")}`).join(" ")}
    </span>
  );
}

describe("useBankAssets", () => {
  it("取到后给出地址，失败的记成失败；卸载时松开引用并 revoke", async () => {
    const revoked: string[] = [];
    // 上限 1：卸载后不再被引用，下一次取图就会把它换出去并 revoke。
    const cache = new AssetCache(
      (path) => (path === "bad.png" ? Promise.reject(new Error("404")) : Promise.resolve(new Blob([path]))),
      1,
      (blob) => `blob:${blob.size}`,
      (url) => revoked.push(url),
    );
    act(() => root.render(<Probe paths={["a.png", "bad.png"]} cache={cache} />));
    expect(host.textContent).toBe("a.png=… bad.png=…");
    await act(async () => {});
    expect(host.textContent).toBe("a.png=blob:5 bad.png=失败");

    act(() => root.unmount());
    await cache.acquire("other.png");
    expect(revoked).toEqual(["blob:5"]);
    root = createRoot(host);
  });
});
