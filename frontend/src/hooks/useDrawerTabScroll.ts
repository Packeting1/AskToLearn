import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

/**
 * antd 抽屉里页签共用同一个滚动容器：切页签时记下旧页签的位置、恢复新页签的位置，
 * 并在内容滚动后给抽屉头加一条细线（`data-scrolled`）。
 * 返回的 `anchor` 要放在抽屉内容里，用它找到所在的 `.study-panel-body`。
 */
export function useDrawerTabScroll<T extends string>(tab: T, active: boolean) {
  const anchor = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<T, number>());
  const current = useRef(tab);

  const body = useCallback(
    () => anchor.current?.closest<HTMLElement>(".study-panel-body") ?? null,
    [],
  );

  useEffect(() => {
    const element = active ? body() : null;
    if (!element) return;
    const header = element.parentElement?.querySelector<HTMLElement>(".study-panel-header");
    const mark = () => {
      if (header) header.dataset.scrolled = String(element.scrollTop > 0);
    };
    mark();
    element.addEventListener("scroll", mark, { passive: true });
    return () => element.removeEventListener("scroll", mark);
  }, [active, body]);

  useLayoutEffect(() => {
    if (current.current === tab) return;
    current.current = tab;
    const element = body();
    if (element) element.scrollTop = positions.current.get(tab) ?? 0;
  }, [tab, body]);

  /** 切页签之前调用：记下离开的这一页滚到了哪里。 */
  const remember = useCallback(() => {
    const element = body();
    if (element) positions.current.set(current.current, element.scrollTop);
  }, [body]);

  return { anchor, remember };
}
