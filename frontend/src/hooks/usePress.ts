import { type MouseEvent, type PointerEvent, useRef } from "react";

export interface PressHandlers {
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: PointerEvent<HTMLElement>) => void;
  onClick: (event: MouseEvent<HTMLElement>) => void;
}

function isDisabled(event: { currentTarget: EventTarget }): boolean {
  return event.currentTarget instanceof HTMLButtonElement && event.currentTarget.disabled;
}

/** 手指在按钮外面松开不算点了它（触屏的隐式指针捕获会把抬手也送到按下的那个元素上）。 */
function insideButton(event: PointerEvent<HTMLElement>): boolean {
  const rect = event.currentTarget.getBoundingClientRect();
  // 没排版（测试环境、还没显示）时量不出框，按「框里」算。
  if (rect.width === 0 && rect.height === 0) return true;
  return (
    event.clientX >= rect.left &&
    event.clientX <= rect.right &&
    event.clientY >= rect.top &&
    event.clientY <= rect.bottom
  );
}

/**
 * 画板上的按钮：按下就生效。
 *
 * iPad 上点这些按钮，第一下常常只把焦点给按钮，click 根本不派发（触控笔点尤其明显），
 * 要点两次才有反应。这里改成在 pointerup 里直接执行，不等 click：
 * - 鼠标 / 手指 / 触控笔：pointerup 执行一次，随后那次 click 丢掉（`detail` 大于 0）；
 * - 键盘 Enter / Space、辅助技术、程序里的 `click()`：没有指针事件，由 click 执行（`detail` 为 0）；
 * - 一次交互只执行一次，任何路径都不会双触发。
 *
 * 按下时还挡掉默认行为（只在非鼠标时），按钮不抢焦点：软键盘不会因此收起来，
 * 页面也不会被顶一下。
 */
export function usePress(): (onPress: () => void, disabled?: boolean) => PressHandlers {
  /** 这一次按下是哪个指针按在哪个按钮上：同时按下多个也能各管各的。 */
  const pressed = useRef(new Map<number, EventTarget>());
  /** pointerup 已经执行过这一次的交互，等着把随后的 click 吃掉。 */
  const handled = useRef(false);

  return (onPress, disabled = false) => ({
    onPointerDown: (event) => {
      handled.current = false;
      if (disabled || isDisabled(event)) return;
      pressed.current.set(event.pointerId, event.currentTarget);
      if (event.pointerType !== "mouse") event.preventDefault();
    },
    onPointerUp: (event) => {
      const element = pressed.current.get(event.pointerId);
      pressed.current.delete(event.pointerId);
      if (disabled || isDisabled(event)) return;
      if (element !== event.currentTarget) return;
      if (!insideButton(event)) return;
      handled.current = true;
      onPress();
    },
    onPointerCancel: (event) => {
      pressed.current.delete(event.pointerId);
    },
    onClick: (event) => {
      const ran = handled.current;
      handled.current = false;
      if (disabled || isDisabled(event)) return;
      // 同一次按下的 click 尾巴：动作已经做过了。
      if (ran && event.detail > 0) return;
      onPress();
    },
  });
}
