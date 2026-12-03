import { useLayoutEffect } from "react";

import { applyWindowControls } from "../lib/windowControls";

/**
 * iPadOS 26 窗口化时在顶部留出系统窗口按钮的位置（见 lib/windowControls.ts）。
 * 跟着窗口尺寸重算：拖成窗口化就留，进全屏就收回去。
 * 用 layout effect：首帧绘制前就要把让位量打开，否则外壳会先画在系统按钮底下再跳下来。
 */
export function useWindowControls(): void {
  useLayoutEffect(() => {
    applyWindowControls();
    window.addEventListener("resize", applyWindowControls);
    window.addEventListener("orientationchange", applyWindowControls);
    return () => {
      window.removeEventListener("resize", applyWindowControls);
      window.removeEventListener("orientationchange", applyWindowControls);
    };
  }, []);
}
