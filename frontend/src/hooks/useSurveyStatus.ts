import { useCallback, useEffect, useRef, useState } from "react";

import type { BackendConfig } from "../lib/backend";
import { type SurveyStatus, fetchSurvey } from "../lib/survey";

interface SurveyState {
  status: SurveyStatus;
  updated_at: string | null;
}

/**
 * 问卷填到哪一步了。`status` 是 `undefined` 时表示还不知道或者后端没有问卷接口
 * （旧版本、没开记忆），界面据此隐藏入口、不自动弹问卷。
 */
export function useSurveyStatus(enabled: boolean, config: BackendConfig) {
  const [state, setState] = useState<SurveyState>();
  const controller = useRef<AbortController>(undefined);

  const refresh = useCallback(() => {
    if (!enabled) return;
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    fetchSurvey(current.signal).then(
      (view) => {
        if (current.signal.aborted) return;
        setState(view && { status: view.status, updated_at: view.updated_at });
      },
      () => {
        if (!current.signal.aborted) setState(undefined);
      },
    );
  }, [enabled]);

  useEffect(() => {
    refresh();
    return () => controller.current?.abort();
  }, [refresh, config]);

  return {
    status: enabled ? state?.status : undefined,
    updatedAt: enabled ? (state?.updated_at ?? null) : null,
    refresh,
  };
}
