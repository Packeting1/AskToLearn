/** 软键盘、触控笔工具栏占掉的高度超过这个值，才当作"键盘开着"。 */
const KEYBOARD_MIN_PX = 120;

export interface ViewportMetrics {
  /** 可见区域相对布局视口顶部的偏移；iOS 为了露出输入框会把可见区域往上挪。 */
  top: number;
  height: number;
  keyboard: boolean;
}

/**
 * 可见视口和布局视口的差：软键盘、Apple Pencil 的手写工具栏弹出时，iOS 不缩小页面，
 * 而是把可见区域顶上去，页面底下就露出一条底色。界面按可见视口摆放就没有这条缝。
 */
export function viewportMetrics(
  visual: { height: number; offsetTop: number },
  layoutHeight: number,
): ViewportMetrics {
  return {
    top: Math.max(0, visual.offsetTop),
    height: visual.height,
    keyboard: layoutHeight - visual.height > KEYBOARD_MIN_PX,
  };
}
