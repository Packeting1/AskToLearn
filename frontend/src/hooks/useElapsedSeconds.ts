import { useEffect, useState } from "react";

/**
 * `running` 期间每秒刷新的已用秒数；停下后保留最后一次的值（用来写「思考了 N 秒」）。
 * 从没运行过是 0。
 */
export function useElapsedSeconds(running: boolean): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) return;
    const startedAt = Date.now();
    const timer = window.setInterval(
      () => setSeconds(Math.floor((Date.now() - startedAt) / 1000)),
      1000,
    );
    return () => {
      window.clearInterval(timer);
      setSeconds(Math.round((Date.now() - startedAt) / 1000));
    };
  }, [running]);
  return seconds;
}
