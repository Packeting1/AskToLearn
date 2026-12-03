/**
 * iPadOS 26 窗口化时，系统把窗口按钮（关闭 / 最小化 / 全屏）浮在窗口左上角，压在网页上面，
 * 而且不计入安全区。后端在 iOS 上把 tao 的窗口控件样式换成了 `unified`（见
 * `src-tauri/src/lib.rs`），所以这里要判断"现在是不是窗口化"，让外壳在顶部空出一条。
 *
 * 判断依据：iOS 26 及以上、屏幕短边像 iPad、窗口比屏幕小。全屏时窗口和屏幕一样大，
 * 系统按钮也会收起来，就不留；iPhone 上窗口永远等于屏幕，也不会误判。
 */

/** 给系统窗口按钮留出的高度（pt）。按钮本身约 28pt，加边距取 44。 */
export const WINDOW_CONTROLS_TOP = 44;

/** 从 WKWebView 的 UA（`… CPU OS 26_0 like Mac OS X …`）里取主版本号。 */
export function iosMajorVersion(userAgent: string): number | null {
  const match = /OS (\d+)[_.]/.exec(userAgent);
  return match ? Number(match[1]) : null;
}

interface WindowMetrics {
  userAgent: string;
  screenWidth: number;
  screenHeight: number;
  innerWidth: number;
  innerHeight: number;
}

/** 要留出的高度：0 表示不用留。 */
export function windowControlInset({
  userAgent,
  screenWidth,
  screenHeight,
  innerWidth,
  innerHeight,
}: WindowMetrics): number {
  const major = iosMajorVersion(userAgent);
  if (major === null || major < 26) return 0;

  const screenShort = Math.min(screenWidth, screenHeight);
  if (screenShort < 700) return 0; // iPhone

  // 用面积判断，不受横竖屏时 screen.width / height 谁跟谁转的影响：
  // 全屏时两者相等，窗口化时一定更小。差几平方像素是取整，不算窗口化。
  const screenArea = screenWidth * screenHeight;
  const windowArea = innerWidth * innerHeight;
  return windowArea < screenArea - 4 ? WINDOW_CONTROLS_TOP : 0;
}

/** 按当前窗口尺寸写 `<html data-window-controls>`；CSS 据此把 `--window-controls-top` 打开。 */
export function applyWindowControls(): void {
  const inset = windowControlInset({
    userAgent: navigator.userAgent,
    screenWidth: window.screen.width,
    screenHeight: window.screen.height,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
  });
  const root = document.documentElement;
  // resize 期间窗口尺寸每像素都会报一次：值没变就不要写 dataset，
  // 否则每次都会让根节点上的样式失效一遍。
  if (inset > 0) {
    if (root.dataset.windowControls !== "1") root.dataset.windowControls = "1";
  } else if (root.dataset.windowControls !== undefined) {
    delete root.dataset.windowControls;
  }
}
