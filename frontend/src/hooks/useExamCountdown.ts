import { useEffect, useState } from "react";

/**
 * 考场倒计时：只在窗口可见时本地递减。真正的时间以服务端为准（交卷时按 started_at 算），
 * 所以窗口切走再回来时由调用方重新取一次 `remaining_seconds` 校准。
 */
export function useExamCountdown(initialSeconds: number): { left: number; sync: (seconds: number) => void } {
  const [left, setLeft] = useState(initialSeconds);

  useEffect(() => {
    const timer = setInterval(() => {
      // iOS 上切到后台时定时器会被节流，这里也不装作时间在走。
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      setLeft((value) => value - 1);
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  return { left, sync: setLeft };
}
