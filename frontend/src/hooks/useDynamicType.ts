import { useEffect, useState } from "react";

import { measureBodyFont, scaleFromBodySize } from "../lib/dynamicType";
import { isIOSDevice } from "../lib/platform";

/**
 * 跟随 iOS 的"文字大小"（动态字体）：返回放大倍数，同时写成 --type-scale 给样式用。
 * 系统设置改了字号后，回到应用时重新量一次。
 */
export function useDynamicType(): number {
  const [scale, setScale] = useState(1);

  useEffect(() => {
    if (!isIOSDevice()) return;
    const update = () => setScale(scaleFromBodySize(measureBodyFont()));
    update();
    window.addEventListener("resize", update);
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  useEffect(() => {
    document.documentElement.style.setProperty("--type-scale", String(scale));
  }, [scale]);

  return scale;
}
