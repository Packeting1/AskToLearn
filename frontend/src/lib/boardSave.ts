import type { Stroke } from "./board";

/** 抬一笔就整块序列化太贵（笔多了是 O(n²)），合并成一次尾随写入。 */
export const BOARD_SAVE_DELAY_MS = 600;

export interface BoardSaver {
  schedule(id: string, strokes: Stroke[]): void;
  /** 立刻写入还没落盘的笔迹；页面隐藏、切会话、关闭画板、卸载时调用。 */
  flush(): void;
}

export function createBoardSaver(
  save: (id: string, strokes: Stroke[]) => void,
  delay = BOARD_SAVE_DELAY_MS,
): BoardSaver {
  let pending: { id: string; strokes: Stroke[] } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const next = pending;
    pending = undefined;
    if (next) save(next.id, next.strokes);
  };

  return {
    schedule(id, strokes) {
      // 每次带上当时的会话 id：防抖期间切了会话，flush 也不会把旧笔迹写进新会话。
      pending = { id, strokes };
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(flush, delay);
    },
    flush,
  };
}
