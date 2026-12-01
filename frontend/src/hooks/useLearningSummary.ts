import { useCallback, useEffect, useRef, useState } from "react";

import type { BackendConfig } from "../lib/backend";
import { dueTotal, fetchLearning, fetchNotes } from "../lib/learning";

export interface LearningSummary {
  /** 到期待复习的知识点名（最多 20 个）。 */
  dueNames: string[];
  /** 到期总数，不受 `dueNames` 条数上限影响。 */
  dueCount: number;
  /** 笔记里有没有"卡点"。 */
  hasConfusion: boolean;
}

const EMPTY: LearningSummary = { dueNames: [], dueCount: 0, hasConfusion: false };

/**
 * 侧栏徽标和欢迎页起手按钮用的一点摘要。开着时在挂载、窗口重新获得焦点时取一次，
 * 一次回答结束后由调用方 `refresh`（不轮询）；后端不可用就当作什么都没有，不报错。
 */
export function useLearningSummary(enabled: boolean, config: BackendConfig) {
  const [summary, setSummary] = useState(EMPTY);
  const controller = useRef<AbortController>(undefined);

  const refresh = useCallback(() => {
    if (!enabled) return;
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    Promise.all([fetchLearning(current.signal), fetchNotes(current.signal)])
      .then(([view, notes]) => {
        if (current.signal.aborted) return;
        setSummary({
          dueNames: view.due.map((concept) => concept.display),
          dueCount: dueTotal(view),
          hasConfusion: notes.some((note) => note.kind === "confusion"),
        });
      })
      .catch(() => {
        if (!current.signal.aborted) setSummary(EMPTY);
      });
  }, [enabled]);

  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      controller.current?.abort();
    };
  }, [refresh, config]);

  return { summary: enabled ? summary : EMPTY, refresh };
}
