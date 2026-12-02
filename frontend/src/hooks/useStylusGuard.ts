import { type RefObject, useEffect } from "react";

interface StylusTouch {
  touchType?: string;
}

/**
 * 手写画布上拦下 Apple Pencil 的 touchstart / touchmove。
 *
 * iPadOS 的 Safari / WKWebView 会把笔尖离屏后很快再落下的那一下交给系统手势（Scribble、
 * 双击缩放）：这一下的 pointerdown 根本不会到页面，表现就是「快速换笔画，第二笔没反应」
 * （WebKit bug 217430）。`touch-action: none` 和 pointer 事件上的 preventDefault 都挡不住，
 * 只有在笔的 touch 事件上 preventDefault 才有效；pointer 事件照常派发，手指的触摸不动。
 * 监听必须是 `passive: false`，否则 preventDefault 被忽略。
 */
export function useStylusGuard(target: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = target.current;
    if (!element) return;
    const guard = (event: Event) => {
      const touches = (event as Event & { changedTouches?: ArrayLike<StylusTouch> }).changedTouches;
      if (touches && Array.from(touches).some((touch) => touch.touchType === "stylus")) {
        event.preventDefault();
      }
    };
    element.addEventListener("touchstart", guard, { passive: false });
    element.addEventListener("touchmove", guard, { passive: false });
    return () => {
      element.removeEventListener("touchstart", guard);
      element.removeEventListener("touchmove", guard);
    };
  }, [target]);
}
