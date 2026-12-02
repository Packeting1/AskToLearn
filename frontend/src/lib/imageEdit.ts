/** 图片编辑器的几何：裁剪框用相对「当前（已旋转的）图片」的 0–1 坐标，和屏幕上画多大无关。 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Handle = "move" | "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export const FULL_RECT: Rect = { x: 0, y: 0, w: 1, h: 1 };

/** 裁剪框每边至少占图的这么多，免得缩成一个点、手柄互相盖住。 */
export const MIN_CROP = 0.15;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** 顺时针转 `turns` 个 90° 之后的尺寸：奇数次宽高互换。 */
export function rotatedSize(
  width: number,
  height: number,
  turns: number,
): { width: number; height: number } {
  return turns % 2 === 0 ? { width, height } : { width: height, height: width };
}

/** 图片转 90° 时裁剪框跟着转，框住的还是原来那一块内容。`1` 顺时针，`-1` 逆时针。 */
export function rotateRect(rect: Rect, direction: 1 | -1): Rect {
  return direction === 1
    ? { x: 1 - rect.y - rect.h, y: rect.x, w: rect.h, h: rect.w }
    : { x: rect.y, y: 1 - rect.x - rect.w, w: rect.h, h: rect.w };
}

/**
 * 拖某个手柄 `dx` / `dy`（同样是 0–1 的比例）之后的新裁剪框：从拖动开始时的框算，
 * 所以反复 move 不会累积误差；结果一定在图内且不小于 `min`。
 */
export function dragRect(
  start: Rect,
  handle: Handle,
  dx: number,
  dy: number,
  min: number = MIN_CROP,
): Rect {
  if (handle === "move") {
    return {
      ...start,
      x: clamp(start.x + dx, 0, 1 - start.w),
      y: clamp(start.y + dy, 0, 1 - start.h),
    };
  }
  let left = start.x;
  let right = start.x + start.w;
  let top = start.y;
  let bottom = start.y + start.h;
  if (handle.includes("w")) left = clamp(left + dx, 0, right - min);
  if (handle.includes("e")) right = clamp(right + dx, left + min, 1);
  if (handle.includes("n")) top = clamp(top + dy, 0, bottom - min);
  if (handle.includes("s")) bottom = clamp(bottom + dy, top + min, 1);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** 裁剪框换成像素：取整，并保证至少 1 像素、不越过图的边。 */
export function cropPixels(
  rect: Rect,
  width: number,
  height: number,
): { sx: number; sy: number; sw: number; sh: number } {
  const sx = clamp(Math.round(rect.x * width), 0, width - 1);
  const sy = clamp(Math.round(rect.y * height), 0, height - 1);
  return {
    sx,
    sy,
    sw: clamp(Math.round(rect.w * width), 1, width - sx),
    sh: clamp(Math.round(rect.h * height), 1, height - sy),
  };
}
