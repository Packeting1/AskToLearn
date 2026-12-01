import { useEffect, useState } from "react";

import {
  type BoardHistory,
  type Stroke,
  createHistory,
  historyShortcut,
  pushHistory,
  redoHistory,
  undoHistory,
} from "../lib/board";

function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

/**
 * 画板的撤销 / 重做。笔迹由外面持有，每次变化都经 onStrokes 交出去；
 * 外面换了一份不是从这里交出去的笔迹（切会话、读完存储），栈就重新开始。
 */
export function useBoardHistory(strokes: Stroke[], onStrokes: (strokes: Stroke[]) => void) {
  const [history, setHistory] = useState(() => createHistory(strokes));
  if (history.present !== strokes) setHistory(createHistory(strokes));

  function apply(next: BoardHistory) {
    if (next === history) return;
    setHistory(next);
    onStrokes(next.present);
  }
  const undo = () => apply(undoHistory(history));
  const redo = () => apply(redoHistory(history));

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const action = historyShortcut(event);
      // 输入框自带撤销，别抢。
      if (!action || isEditable(event.target)) return;
      event.preventDefault();
      if (action === "undo") undo();
      else redo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return {
    strokes: history.present,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    /** amend 为真时并入上一步，不新增撤销点。 */
    commit: (next: Stroke[], amend = false) => apply(pushHistory(history, next, amend)),
    undo,
    redo,
  };
}
