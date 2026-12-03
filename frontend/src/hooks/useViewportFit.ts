import { useEffect } from "react";

import { viewportMetrics } from "../lib/viewport";

/**
 * 把可见视口的位置和高度写成 CSS 变量（--vv-top、--vv-height），软键盘开着时给 <html> 打上
 * data-keyboard="open"。外壳按这两个变量摆放，软键盘弹出时不会露出黑边。
 *
 * 系统输入辅助条（iPadOS 的手写工具栏、硬件键盘的候选条）只浮在页面底部，不算键盘：
 * 外壳照旧铺满整屏，改成把这条的高度写进 --safe-bottom，只让底部控件让开它——
 * 否则外壳被压扁，工具栏下面会留出一片空白。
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
      if (metrics.keyboard) {
        // iOS 26 偶尔会把布局视口本身滚走一截（body 已经是 fixed 也拦不住），
        // 那截滚走的地方就露白。每次量到键盘打开都锁回顶部。
        window.scrollTo(0, 0);
      }
      if (metrics.assist > 0) root.style.setProperty("--safe-bottom", `${metrics.assist}px`);
      else root.style.removeProperty("--safe-bottom");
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
      root.style.removeProperty("--safe-bottom");
      delete root.dataset.keyboard;
    };
  }, []);
}
