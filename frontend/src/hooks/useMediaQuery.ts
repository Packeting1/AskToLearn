import { useCallback, useSyncExternalStore } from "react";

/**
 * 同一个 query 只建一个 MediaQueryList：订阅和取值都用它，
 * 这样组件不会在每次渲染时新建对象 / 重新挂钩子。
 */
const lists = new Map<string, MediaQueryList>();

function getList(query: string): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  let list = lists.get(query);
  if (!list) {
    list = window.matchMedia(query);
    lists.set(query, list);
  }
  return list;
}

function getSnapshot(query: string): boolean {
  return getList(query)?.matches ?? false;
}

/**
 * 只关心一条固定断点是否命中时用它，不要把像素宽度订阅到 React 里：
 * 窗口从 768 拖到 1100 会触发几十次渲染，而这里只在跨过断点的那一次变。
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = getList(query);
      if (!list) return () => undefined;
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    [query],
  );

  return useSyncExternalStore(subscribe, () => getSnapshot(query), () => false);
}
