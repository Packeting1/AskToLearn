/** 软键盘、触控笔工具栏占掉的高度超过这个值，才当作"键盘开着"。 */
const KEYBOARD_MIN_PX = 120;

export interface ViewportMetrics {
  /** 可见区域相对布局视口顶部的偏移；iOS 为了露出输入框会把可见区域往上挪。 */
  top: number;
  height: number;
  /** 软键盘：外壳缩到键盘上面，中间的页面不动。 */
  keyboard: boolean;
  /**
   * 系统输入辅助条占掉的底部高度（iPadOS 的手写工具栏、硬件键盘的候选条）。
   * 它只是浮在页面底部的一条，页面本身并没有被压扁：外壳照旧铺满整屏，
   * 只把底部控件往上让这么一点。缩外壳的话，工具栏下面会留出一片空白。
   */
  assist: number;
}

/**
 * 可见视口和布局视口的差：软键盘、Apple Pencil 的手写工具栏弹出时，iOS 不缩小页面，
 * 而是把可见区域顶上去 / 缩一截，页面底下就露出一条底色。界面按可见视口摆放就没有这条缝。
 *
 * 两种情况的处理不一样：
 * - 软键盘（占掉一大块，常见 250 像素以上）：外壳从屏幕顶部一直铺到键盘上沿。
 *   键盘开着时 iOS 会为了露出输入框把可见区往上挪（`offsetTop` 变大），这里**不跟着挪**：
 *   iOS 26 上 `position: fixed` 会被这个平移一起带走，跟着挪等于把整块界面向下推、
 *   中间留出一片空白。外壳多出来的那一截（`offsetTop`）在键盘上方、屏幕之外，看不见。
 * - 系统辅助条（只占底部几十像素）：外壳保持整屏高，只让底部控件让开这一截，
 *   工具栏浮在内容上，不会把整个界面顶上去、在下面留一条空白。
 */
export function viewportMetrics(
  visual: { height: number; offsetTop: number },
  layoutHeight: number,
): ViewportMetrics {
  const offset = Math.max(0, visual.offsetTop);
  const covered = Math.max(0, layoutHeight - visual.height);
  if (covered > KEYBOARD_MIN_PX) {
    // 下沿落在键盘上沿（offsetTop + 可见高度），上沿留在屏幕顶部。
    return {
      top: 0,
      height: Math.min(layoutHeight, offset + visual.height),
      keyboard: true,
      assist: 0,
    };
  }
  if (covered > 0) {
    // 底部少了一小截：系统在页面底下浮了一条辅助条，页面本身没有变矮。
    return { top: 0, height: layoutHeight, keyboard: false, assist: covered };
  }
  return { top: 0, height: layoutHeight, keyboard: false, assist: 0 };
}
