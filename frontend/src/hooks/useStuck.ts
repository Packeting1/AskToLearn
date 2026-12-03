import { useEffect, useMemo, useState } from "react";

/**
 * `active` 持续一段时间后变成 true，用来判断学生是不是卡在同一道题上。
 * 关掉 `active`（作答了、切页了）就立刻回到 false，下次重新计时。
 */
export function useStuck(active: boolean, delayMs = 90_000): boolean {
  // active 每次变化换一个令牌：重新 active 时上一轮的结果自然失效，不用在 effect 里同步清 state。
  const cycle = useMemo(() => ({ active }), [active]);
  const [fired, setFired] = useState<{ active: boolean } | null>(null);

  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => setFired(cycle), delayMs);
    return () => window.clearTimeout(timer);
  }, [active, cycle, delayMs]);

  return active && fired === cycle;
}
