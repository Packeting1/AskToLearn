/** 左右滑动翻页的判定。纯函数，不碰 DOM 事件，方便单测；DOM 的挂接在 `hooks/useSwipe.ts`。 */

export interface SwipePoint {
  x: number;
  y: number;
  /** 毫秒时间戳。 */
  t: number;
}

/** `left`：手指向左划（翻到下一页）；`right`：向右划（回上一页）。 */
export type SwipeDirection = "left" | "right" | "none";

export interface SwipeRules {
  /** 水平位移达到这么多像素就算。 */
  distance: number;
  /** 位移不够时，速度够快也算，但至少要划这么远。 */
  flickDistance: number;
  /** 快划的速度下限，像素 / 毫秒。 */
  flickVelocity: number;
  /** 水平位移必须是垂直位移的这么多倍，免得读题时的斜向滚动翻了页。 */
  ratio: number;
  /** 按得太久不是划动：多半是选字、长按或慢慢拖。 */
  maxDuration: number;
}

export const SWIPE_RULES: SwipeRules = {
  distance: 56,
  flickDistance: 24,
  flickVelocity: 0.45,
  ratio: 1.6,
  maxDuration: 800,
};

/** 判断「是不是想横着划」比判定翻页松一点，免得斜一点就被当成纵向滚动。 */
const INTENT_RATIO = 1.25;
/** 速度按最后这一段时间算，手指末端的抖动不会把快划拖成慢划。 */
const VELOCITY_WINDOW_MS = 120;

/**
 * 一串采样点 → 方向。多指、长按、斜着划、距离和速度都不够，都是 `none`。
 *
 * - 按**划得最远**的那一点算距离和方向：手指来回抖一下、松手时回弹一点，仍然算划到了。
 * - `locked` 是手指一动就锁定的方向（见 `useSwipe`）：一旦横向意图成立，之后纵向漂移不再否决翻页。
 * - 速度取最后 120ms：慢慢拖到 56px 靠距离，快速一甩靠速度。
 */
export function judgeSwipe(
  samples: readonly SwipePoint[],
  pointers = 1,
  rules: SwipeRules = SWIPE_RULES,
  locked?: Exclude<SwipeDirection, "none">,
): SwipeDirection {
  if (pointers !== 1 || samples.length < 2) return "none";
  const first = samples[0];
  const last = samples[samples.length - 1];
  const duration = last.t - first.t;
  if (duration > rules.maxDuration) return "none";

  let farthest = first;
  for (const point of samples) {
    if (Math.abs(point.x - first.x) > Math.abs(farthest.x - first.x)) farthest = point;
  }
  const horizontal = Math.abs(farthest.x - first.x);
  if (horizontal < rules.flickDistance) return "none";
  const direction: SwipeDirection = farthest.x < first.x ? "left" : "right";
  if (locked && locked !== direction) return "none";
  if (!locked && horizontal <= rules.ratio * Math.abs(farthest.y - first.y)) return "none";

  const window = samples.filter((point) => last.t - point.t <= VELOCITY_WINDOW_MS);
  const anchor = window.length >= 2 ? window[0] : first;
  const elapsed = last.t - anchor.t;
  const velocity = elapsed > 0 ? Math.abs(last.x - anchor.x) / elapsed : Infinity;
  const far = horizontal >= rules.distance;
  const flick = horizontal >= rules.flickDistance && velocity >= rules.flickVelocity;
  if (!far && !flick) return "none";
  return direction;
}

/** 手指还在动的时候：已经能看出是横向意图了吗？（决定要不要让页面跟手、锁住方向。） */
export function isHorizontalIntent(dx: number, dy: number): boolean {
  return Math.abs(dx) >= 10 && Math.abs(dx) > INTENT_RATIO * Math.abs(dy);
}

/** 跟手位移：越拖越费劲，最多拖到 `limit`。 */
export function dragOffset(dx: number, limit = 96): number {
  const pulled = Math.abs(dx) * 0.55;
  return Math.sign(dx) * Math.min(limit, pulled);
}

/** 这些元素上的横向手势有别的用途（选字、输入、横向滚动、画板、公式……）。 */
const BLOCKED = [
  "textarea",
  "input",
  "select",
  "canvas",
  "pre",
  "code",
  "table",
  "img",
  "svg",
  ".katex",
  ".katex-display",
  ".ant-select",
  ".ant-slider",
  ".ant-input",
  "[contenteditable='true']",
  "[data-no-swipe]",
].join(",");

function scrollsHorizontally(element: Element): boolean {
  if (element.scrollWidth <= element.clientWidth + 1) return false;
  const overflow = getComputedStyle(element).overflowX;
  return overflow === "auto" || overflow === "scroll";
}

/** 起点落在不该触发翻页的地方。`boundary` 是挂手势的那个元素，不再往它外面找。 */
export function isSwipeBlocked(target: EventTarget | null, boundary: Element): boolean {
  if (!(target instanceof Element)) return false;
  const hit = target.closest(BLOCKED);
  if (hit && boundary.contains(hit)) return true;
  for (let node: Element | null = target; node && node !== boundary; node = node.parentElement) {
    if (scrollsHorizontally(node)) return true;
  }
  return false;
}
