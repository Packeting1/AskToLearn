import { useEffect, useRef, useState } from "react";

/** 最后一笔之后安静这么久，才去看一眼。 */
export const QUIET_MS = 15_000;
/** 两次调用之间至少隔这么久，省 token。 */
export const MIN_GAP_MS = 90_000;

interface Options {
  enabled: boolean;
  /** 笔迹指纹，空串表示画板是空的。 */
  signature: string;
  /** 正在回答时不去打扰。 */
  paused: boolean;
  /** 看一眼画板，返回要提示的话；没有问题就返回 null。 */
  glance: () => Promise<string | null>;
  onNote: (note: string) => void;
}

/** 画板旁观：笔迹变了又安静下来之后，悄悄让模型看一眼；同一份笔迹只看一次，失败静默吞掉。 */
export function useBoardWatcher({ enabled, signature, paused, glance, onNote }: Options) {
  const latest = useRef({ glance, onNote });
  useEffect(() => {
    latest.current = { glance, onNote };
  });
  const seen = useRef("");
  const lastCall = useRef(-Infinity);
  const [visibleTick, setVisibleTick] = useState(0);

  // 窗口被切走时不发请求；回来后重新排一次。
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) setVisibleTick((tick) => tick + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  useEffect(() => {
    if (!enabled || paused || !signature || signature === seen.current || document.hidden) return;
    let cancelled = false;
    const wait = Math.max(QUIET_MS, lastCall.current + MIN_GAP_MS - Date.now());
    const timer = setTimeout(() => {
      seen.current = signature;
      lastCall.current = Date.now();
      latest.current
        .glance()
        .then((note) => {
          if (note && !cancelled) latest.current.onNote(note);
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
  }, [enabled, paused, signature, visibleTick]);
}
