import { useCallback, useEffect, useRef, useState } from "react";

/** 最后一笔之后安静这么久，才去看一眼。 */
export const QUIET_MS = 15_000;
/** 两次调用之间至少隔这么久，省 token。 */
export const MIN_GAP_MS = 60_000;

interface Options {
  enabled: boolean;
  /** 笔迹指纹，空串表示画板是空的。 */
  signature: string;
  /** 正在回答时不去打扰。 */
  paused: boolean;
  /** 看一眼画板，返回要提示的话；没有问题就返回 null。 */
  glance: () => Promise<string | null>;
  onNote: (note: string) => void;
  /** 自动看了一眼、没有发现问题：界面给一句轻提示，别让人以为没反应。 */
  onEmpty?: () => void;
  /** 安静多久才自动看；设置里可改。 */
  quietMs?: number;
  /** 两次自动调用至少隔多久；设置里可改。 */
  minGapMs?: number;
}

/**
 * 画板旁观：笔迹变了又安静下来之后，悄悄让模型看一眼；同一份笔迹只看一次，失败静默吞掉。
 * 返回的 `glanceNow` 供「现在看看」按钮立即看一次（不受安静时间和最小间隔限制）。
 */
export function useBoardWatcher({
  enabled,
  signature,
  paused,
  glance,
  onNote,
  onEmpty,
  quietMs = QUIET_MS,
  minGapMs = MIN_GAP_MS,
}: Options) {
  const latest = useRef({ glance, onNote, onEmpty });
  useEffect(() => {
    latest.current = { glance, onNote, onEmpty };
  });
  const seen = useRef("");
  const lastCall = useRef(-Infinity);
  const running = useRef(false);
  const [visibleTick, setVisibleTick] = useState(0);

  // 窗口被切走时不发请求；回来后重新排一次。
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) setVisibleTick((tick) => tick + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  const runGlance = useCallback(async (show: boolean) => {
    // undefined 表示「这次没跑」（已经有一个请求在飞），和「看了但没问题」（null）分开。
    if (running.current) return undefined;
    running.current = true;
    try {
      const note = await latest.current.glance();
      if (note && show) latest.current.onNote(note);
      return note;
    } finally {
      running.current = false;
    }
  }, []);

  useEffect(() => {
    if (!enabled || paused || !signature || signature === seen.current || document.hidden) return;
    let cancelled = false;
    const wait = Math.max(quietMs, lastCall.current + minGapMs - Date.now());
    const timer = setTimeout(() => {
      // 「现在看看」在这期间已经看过同一份笔迹，就别再花一次 token。
      if (cancelled || signature === seen.current) return;
      seen.current = signature;
      lastCall.current = Date.now();
      runGlance(false)
        .then((note) => {
          if (cancelled) return;
          // 已经有请求在跑：这次没看，不要弹「没发现问题」。
          if (note === undefined) return;
          if (note) latest.current.onNote(note);
          else latest.current.onEmpty?.();
        })
        .catch(() => {
          // 429、超时、断网都当没看见，等下一次笔迹变化再试。
          seen.current = "";
        });
    }, wait);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled, paused, signature, visibleTick, quietMs, minGapMs, runGlance]);

  const glanceNow = useCallback(async () => {
    if (!signature) return null;
    seen.current = signature;
    lastCall.current = Date.now();
    return runGlance(true);
  }, [signature, runGlance]);

  return { glanceNow };
}
