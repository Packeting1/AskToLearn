import { useSyncExternalStore } from "react";

const DARK_QUERY = "(prefers-color-scheme: dark)";

function supported(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function";
}

function subscribe(onChange: () => void): () => void {
  if (!supported()) return () => undefined;
  const media = window.matchMedia(DARK_QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function snapshot(): boolean {
  return supported() && window.matchMedia(DARK_QUERY).matches;
}

/** 跟随系统的深色模式，antd 主题和 markstream 的公式配色都用它。 */
export function useDarkMode(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
