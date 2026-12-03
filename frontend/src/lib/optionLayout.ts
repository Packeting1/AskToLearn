/** 选项最多排几列；再多在手机上会挤成一条看不清的小字。 */
export const MAX_OPTION_COLUMNS = 4;

export interface OptionColumnsInput {
  /** 选项个数。 */
  count: number;
  /** 容器可用宽度（px）。 */
  available: number;
  /** 最宽的一条选项文字（px）。 */
  maxTextWidth: number;
  /** 每条选项除文字外占的宽度：字母、内边距、边框。 */
  textExtra?: number;
  /** 列间距。 */
  gap?: number;
  maxColumns?: number;
}

/**
 * 选项排几列。只选能整除选项数的列数，避免出现「一行 3 个、下一行 1 个」这种末行残缺；
 * 短选项优先多列（4 → 4×1 / 2×2），长选项退回一行一个。
 */
export function columnsForOptions({
  count,
  available,
  maxTextWidth,
  textExtra = 48,
  gap = 8,
  maxColumns = MAX_OPTION_COLUMNS,
}: OptionColumnsInput): number {
  if (count <= 1 || available <= 0) return 1;

  const perOption = Math.max(1, maxTextWidth + textExtra);
  for (let columns = Math.min(count, maxColumns); columns > 1; columns--) {
    if (count % columns !== 0) continue;
    if (columns * perOption + (columns - 1) * gap <= available) return columns;
  }
  return 1;
}
