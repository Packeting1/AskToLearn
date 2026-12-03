import { useLayoutEffect, useState } from "react";

import { measureBodyFont, scaleFromBodySize } from "../lib/dynamicType";
import { isIOSDevice } from "../lib/platform";

/**
 * 跟随 iOS 的"文字大小"（动态字体）：返回放大倍数，同时写成 --type-scale 给样式用。
 * 系统设置改了字号后，回到应用时重新量一次。
 */
export function useDynamicType(): number {
  const [scale, setScale] = useState(1);

  useLayoutEffect(() => {
    if (!isIOSDevice()) return;
    let frame = 0;

    const measure = () => {
      frame = 0;
      // 切到后台时不排版也不显示，量了只会白唤醒一次渲染。
      if (document.hidden) return;
      setScale((current) => {
        const next = scaleFromBodySize(measureBodyFont());
        return next === current ? current : next;
      });
    };
    // resize / 轮换 / 回到前台常常连着来一串，合并到下一帧量一次。
    const update = () => {
      if (frame) return;
      frame = requestAnimationFrame(measure);
    };

    update();
    window.addEventListener("resize", update);
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("resize", update);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  // 字号是布局属性：写在绘制前，避免先用旧倍数排一遍再改。
  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--type-scale", String(scale));
  }, [scale]);

  return scale;
}
