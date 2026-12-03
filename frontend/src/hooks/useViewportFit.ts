import { useEffect } from "react";

import type { ViewportMetrics } from "../lib/viewport";
import { viewportMetrics } from "../lib/viewport";

/** 只有整组度量都没变时才跳过；变量逐个比较，避免改一个值也把四个都重写。 */
function sameMetrics(left: ViewportMetrics | undefined, right: ViewportMetrics): boolean {
  return (
    left !== undefined &&
    left.top === right.top &&
    left.height === right.height &&
    left.keyboard === right.keyboard &&
    left.assist === right.assist
  );
}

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
    let frame = 0;
    let last: ViewportMetrics | undefined;

    const apply = () => {
      const metrics = viewportMetrics(
        { height: visual?.height ?? window.innerHeight, offsetTop: visual?.offsetTop ?? 0 },
        window.innerHeight,
      );
      if (metrics.keyboard && window.scrollY !== 0) {
        // iOS 26 偶尔会把布局视口本身滚走一截（body 已经是 fixed 也拦不住），
        // 那截滚走的地方就露白。量到键盘打开、而且确实被滚走时才锁回顶部。
        window.scrollTo(0, 0);
      }
      if (sameMetrics(last, metrics)) return;

      // visualViewport 的 resize / scroll 会连着来一串：只在真的变了时才写，
      // 否则每一帧都改根节点上的变量，整棵子树都要重新算样式。
      const previous = last;
      last = metrics;
      if (previous?.top !== metrics.top) {
        root.style.setProperty("--vv-top", `${metrics.top}px`);
      }
      if (previous?.height !== metrics.height) {
        root.style.setProperty("--vv-height", `${metrics.height}px`);
      }
      if (previous?.assist !== metrics.assist) {
        if (metrics.assist > 0) root.style.setProperty("--safe-bottom", `${metrics.assist}px`);
        else root.style.removeProperty("--safe-bottom");
      }
      if (previous?.keyboard !== metrics.keyboard) {
        root.dataset.keyboard = metrics.keyboard ? "open" : "closed";
      }
    };

    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        apply();
      });
    };

    apply();
    visual?.addEventListener("resize", schedule);
    visual?.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("orientationchange", schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      visual?.removeEventListener("resize", schedule);
      visual?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", schedule);
      root.style.removeProperty("--vv-top");
      root.style.removeProperty("--vv-height");
      root.style.removeProperty("--safe-bottom");
      delete root.dataset.keyboard;
    };
  }, []);
}
