export interface Point {
  x: number;
  y: number;
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * 拖动偏移夹在可见区里。`base` 是偏移为 0 时浮窗的位置（软键盘弹出会改变它，
 * 所以每次都按当前的算）；浮窗比可见区还大时贴着左上，保证标题栏够得着。
 */
export function clampOffset(base: Box, offset: Point, bounds: Box): Point {
  const fit = (value: number, low: number, high: number) =>
    Math.min(Math.max(value, low), Math.max(low, high));
  return {
    x: fit(offset.x, bounds.left - base.left, bounds.right - base.right),
    y: fit(offset.y, bounds.top - base.top, bounds.bottom - base.bottom),
  };
}

/**
 * 从「问 AI」预填的提问里取出题目材料：这些提问都是「开场一句 / 题干、选项、作答、答案 / 最后一句请求」，
 * 按空行分块，去掉首尾两块剩下的就是材料。分块不到三块（自由提问、引用）说明没有可折叠的材料。
 */
export function askContext(prompt: string): string | undefined {
  const blocks = prompt
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean);
  if (blocks.length < 3) return undefined;
  return blocks.slice(1, -1).join("\n\n");
}
