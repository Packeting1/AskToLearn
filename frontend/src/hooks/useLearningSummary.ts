import { useCallback, useEffect, useRef, useState } from "react";

import type { BackendConfig } from "../lib/backend";
import { dueTotal, fetchLearning, fetchNotes } from "../lib/learning";
import { type TodayPlan, fetchPlan, todayPlan } from "../lib/plan";

export interface LearningSummary {
  /** 到期待复习的知识点名（最多 20 个）。 */
  dueNames: string[];
  /** 最薄弱的几个考点，给模型和今日简报用。 */
  weakTopics: string[];
  /** 到期总数，不受 `dueNames` 条数上限影响。 */
  dueCount: number;
  /** 笔记里有没有"卡点"。 */
  hasConfusion: boolean;
  /** 画像里有考试日期、计划却还是空的：欢迎页该提议制定计划。 */
  needsPlan: boolean;
  /** 今天的日计划（含逾期）摘要，欢迎页的「今天计划」卡用；没有就是 null。 */
  todayPlan: TodayPlan | null;
  /** 画像里的目标院校与专业，侧栏和个人资料卡用。 */
  goal: string | null;
  examDaysLeft: number | null;
}

const EMPTY: LearningSummary = {
  dueNames: [],
  weakTopics: [],
  dueCount: 0,
  hasConfusion: false,
  needsPlan: false,
  todayPlan: null,
  goal: null,
  examDaysLeft: null,
};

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
    Promise.all([fetchLearning(current.signal), fetchNotes(current.signal), fetchPlan(current.signal)])
      .then(([view, notes, plan]) => {
        if (current.signal.aborted) return;
        setSummary({
          dueNames: view.due.map((concept) => concept.display),
          weakTopics: (view.weak ?? []).slice(0, 5).map((concept) => concept.display),
          dueCount: dueTotal(view),
          hasConfusion: notes.some((note) => note.kind === "confusion"),
          needsPlan:
            view.profile.some((item) => item.key === "exam_date" && item.value) &&
            plan.items.length === 0,
          todayPlan: todayPlan(plan.items, plan.today),
          goal: view.profile.find((item) => item.key === "goal")?.value?.trim() || null,
          examDaysLeft: view.exam_days_left ?? null,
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
