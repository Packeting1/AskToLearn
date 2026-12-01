import { useEffect } from "react";

import { viewportMetrics } from "../lib/viewport";

/**
 * 把可见视口的位置和高度写成 CSS 变量（--vv-top、--vv-height），键盘开着时给 <html> 打上
 * data-keyboard="open"。外壳按这两个变量摆放，软键盘或触控笔工具栏弹出时不会露出黑边。
 */
export function useViewportFit() {
  useEffect(() => {
    const visual = window.visualViewport;
    const root = document.documentElement;

    const apply = () => {
      const metrics = viewportMetrics(
        { height: visual?.height ?? window.innerHeight, offsetTop: visual?.offsetTop ?? 0 },
        window.innerHeight,
      );
      root.style.setProperty("--vv-top", `${metrics.top}px`);
      root.style.setProperty("--vv-height", `${metrics.height}px`);
      root.dataset.keyboard = metrics.keyboard ? "open" : "closed";
    };

    apply();
    visual?.addEventListener("resize", apply);
    visual?.addEventListener("scroll", apply);
    window.addEventListener("resize", apply);
    window.addEventListener("orientationchange", apply);
    return () => {
      visual?.removeEventListener("resize", apply);
      visual?.removeEventListener("scroll", apply);
      window.removeEventListener("resize", apply);
      window.removeEventListener("orientationchange", apply);
      root.style.removeProperty("--vv-top");
      root.style.removeProperty("--vv-height");
      delete root.dataset.keyboard;
    };
  }, []);
}
