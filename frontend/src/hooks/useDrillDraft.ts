import { useLayoutEffect, useRef, useState } from "react";
import { CONFIDENCE, type Confidence, type Drill } from "../lib/drills";
import { scopedStorageKey } from "../lib/userScope";

interface Draft {
  choice?: number;
  confidence?: Confidence;
  level: number;
  changes: number;
  elapsed: number;
}

function readDraft(key: string, options: number): Draft {
  try {
    const data: Draft = JSON.parse(localStorage.getItem(scopedStorageKey(key)) ?? "null");
    if (data && (data.choice === undefined || (Number.isInteger(data.choice) && data.choice >= 0 && data.choice < options)) &&
        (data.confidence === undefined || Object.keys(CONFIDENCE).includes(data.confidence)) &&
        Number.isInteger(data.level) && data.level >= 0 && data.level <= 2 &&
        Number.isInteger(data.changes) && data.changes >= 0 && data.changes <= 10000 &&
        Number.isFinite(data.elapsed) && data.elapsed >= 0) return data;
  } catch { /* 存储受限或草稿损坏时仍能作答 */ }
  return { level: 0, changes: 0, elapsed: 0 };
}

export function clearSubmittedDrafts(drill: Drill, deleted = false) {
  drill.rounds.forEach((round, index) => {
    const key = scopedStorageKey(`drill/${drill.id}/${index + 1}`);
    try {
      if (deleted || round.attempt) localStorage.removeItem(key);
      if (deleted || round.feedback) sessionStorage.removeItem(key);
    } catch { /* 存储不可用 */ }
  });
}

/** Question 按版本重新挂载。选项和用时可跨重启，文字仅留在当前标签页。 */
export function useDrillDraft(path: string, options: number, answering: boolean) {
  const key = scopedStorageKey(`drill${path}`);
  const [draft, setDraft] = useState(() => readDraft(`drill${path}`, options));
  const [reason, setReason] = useState(() => {
    try { return sessionStorage.getItem(key)?.slice(0, 600) ?? ""; }
    catch { return ""; }
  });
  const clock = useRef<{ elapsed: number; start?: number }>({ elapsed: draft.elapsed });
  function elapsed() {
    const { elapsed, start } = clock.current;
    return Math.min(86400000, elapsed + (start === undefined ? 0 : performance.now() - start));
  }
  useLayoutEffect(() => {
    if (!answering) return;
    const timer = clock.current;
    function update(visible: boolean) {
      timer.elapsed = elapsed();
      timer.start = visible ? performance.now() : undefined;
      try { localStorage.setItem(key, JSON.stringify({ ...draft, elapsed: timer.elapsed })); }
      catch { /* 不阻塞提交 */ }
    }
    const sync = () => update(!document.hidden);
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      update(false);
    };
  }, [answering, draft, key]);

  function editReason(value: string) {
    setReason(value);
    try { sessionStorage.setItem(key, value); } catch { /* 本轮可继续输入 */ }
  }
  return { draft, setDraft, reason, editReason, elapsed };
}
