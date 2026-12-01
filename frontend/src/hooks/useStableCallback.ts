import { useEffect, useRef, useState } from "react";

/**
 * 引用永远不变的函数，调用时转到最新一次渲染里的实现。
 * 给 React.memo 的子组件当回调：App 流式渲染时这些 props 不能每次换新引用。
 */
export function useStableCallback<Args extends unknown[], Result>(
  callback: (...args: Args) => Result,
): (...args: Args) => Result {
  const latest = useRef(callback);
  useEffect(() => {
    latest.current = callback;
  });
  const [stable] = useState(() => (...args: Args) => latest.current(...args));
  return stable;
}
