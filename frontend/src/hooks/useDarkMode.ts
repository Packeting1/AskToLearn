import { createContext, useContext, useSyncExternalStore } from "react";

import type { ThemeMode } from "../lib/prefs";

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

/**
 * App 最终用的明暗。antd 组件自己跟着 ConfigProvider 走；
 * 不归 antd 管的部分（代码高亮、图表、公式配色）从这里取。
 */
export const DarkModeContext = createContext(false);

export function useIsDark(): boolean {
  return useContext(DarkModeContext);
}

/** 是否用深色：设置里选了浅色/深色就用它，选"跟随系统"时听系统的。 */
export function useDarkMode(mode: ThemeMode = "system"): boolean {
  const systemDark = useSyncExternalStore(subscribe, snapshot, () => false);
  if (mode === "dark") return true;
  if (mode === "light") return false;
  return systemDark;
}
