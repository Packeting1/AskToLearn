import { useEffect, useState } from "react";

import { ASSET_PATTERN, assetPathsIn } from "../lib/bank";
import { type AssetCache, bankAssets } from "../lib/bankAssets";

/** 图片还没取到、或取失败时显示的占位（1x1 透明）。 */
const PLACEHOLDER = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

/** 取一批题库图片，返回 路径 → blob 地址；取失败的记成 null，还在取的没有键。 */
export function useBankAssets(
  paths: string[],
  cache: AssetCache = bankAssets,
): Record<string, string | null> {
  const [urls, setUrls] = useState<Record<string, string | null>>({});
  const key = paths.join("\n");
  useEffect(() => {
    const wanted = key === "" ? [] : key.split("\n");
    let live = true;
    for (const path of wanted) {
      cache.acquire(path).then(
        (url) => live && setUrls((current) => ({ ...current, [path]: url })),
        () => live && setUrls((current) => ({ ...current, [path]: null })),
      );
    }
    return () => {
      live = false;
      for (const path of wanted) cache.release(path);
    };
  }, [key, cache]);
  return urls;
}

export function useBankAsset(path: string | undefined, cache?: AssetCache): string | null | undefined {
  const urls = useBankAssets(path ? [path] : [], cache);
  return path ? urls[path] : undefined;
}

/** 把 Markdown 里的 `/bank/assets/…` 换成可显示的 blob 地址；没取到的先给占位。 */
export function useBankMarkdown(text: string, cache?: AssetCache): string {
  const urls = useBankAssets(assetPathsIn(text), cache);
  return text.replace(ASSET_PATTERN, (_, path: string) => urls[path] ?? PLACEHOLDER);
}
