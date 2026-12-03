/** 老师主动提示的底座：决定要不要打扰、走预算、请求一句提示，并把结果交给界面。
 *
 * 策略本身在 `lib/teacherSignals.ts`；这里只负责一次应用会话内的预算、去重和请求生命周期。
 * 提示不是错误：请求失败、限流、返回空都静默，学生不该为“老师没想好”看到报错。
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { fetchAssist } from "../lib/api";
import type { AssistInput, AssistTrigger } from "../lib/api";
import type { LearningState, ViewState } from "../lib/chat";
import {
  budgetAllows,
  decideSignal,
  rememberSignal,
  type SignalInput,
  type TeacherSignal,
} from "../lib/teacherSignals";

export interface TeacherNoticeData {
  key: string;
  hint: string;
  trigger: AssistTrigger;
}

/** 做题组件平时只需要给信号；题干和选项可选，用来让提示更具体。 */
export interface TeacherConsiderInput extends SignalInput {
  question?: string;
  options?: string[];
  concept?: string;
  /** 和 `fetchAssist` 的字段对齐；只传 `elapsedMs` 也会自动转过去。 */
  elapsed_ms?: number;
  excerpt?: string;
  level?: 1 | 2 | 3;
}

/** 主动请求的附加内容；`target` 只用来组成去重 key，不会发给后端。 */
export interface TeacherRequestPayload extends Omit<AssistInput, "trigger" | "view" | "learning"> {
  target?: string;
}

export interface TeacherAnswerInput {
  concept?: string;
  correct: boolean;
  question?: string;
  options?: string[];
  target?: string;
}

export interface TeacherApi {
  consider: (input: TeacherConsiderInput) => void;
  request: (trigger: AssistTrigger, payload?: TeacherRequestPayload) => Promise<void>;
  /** 记一次作答：同一考点连错两次时主动提示；答对就清掉连错。 */
  recordAnswer: (input: TeacherAnswerInput) => void;
  notice: TeacherNoticeData | null;
  dismissNotice: () => void;
  /** 把提示原样交给上层输入框。 */
  onAsk: (text: string) => void;
}

export interface TeacherProviderProps {
  enabled: boolean;
  examMode: boolean;
  view?: ViewState;
  learning?: LearningState;
  returningDays?: number | null;
  /** 学生正在输入、录音或拖画板；不传时自动看当前焦点是否在输入控件里。 */
  focused?: boolean;
  onAsk: (text: string) => void;
  dismissed: Record<string, number>;
  onDismiss: (key: string) => void;
  children?: ReactNode;
}

const TeacherContext = createContext<TeacherApi | null>(null);

export function useTeacher(): TeacherApi {
  const value = useContext(TeacherContext);
  if (!value) throw new Error("useTeacher 必须在 TeacherProvider 内使用");
  return value;
}

/** 做题卡在测试或独立预览里可能没有 Provider：拿不到就当作没有老师，不报错。 */
export function useTeacherOptional(): TeacherApi | null {
  return useContext(TeacherContext);
}

function editingNow(): boolean {
  if (typeof document === "undefined") return false;
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return false;
  return (
    active.isContentEditable ||
    active.tagName === "INPUT" ||
    active.tagName === "TEXTAREA" ||
    active.tagName === "SELECT"
  );
}

function keyOf(trigger: AssistTrigger, target: string | undefined): string {
  return `${trigger}:${target?.trim() || "default"}`;
}

export function TeacherProvider({
  enabled,
  examMode,
  view,
  learning,
  returningDays,
  focused = false,
  onAsk,
  dismissed,
  onDismiss,
  children,
}: TeacherProviderProps) {
  const [notice, setNotice] = useState<TeacherNoticeData | null>(null);
  const noticeRef = useRef<TeacherNoticeData | null>(null);
  /** 一场应用会话内的预算；关掉应用就重来，不写盘。 */
  const budget = useRef<{ sessionCount: number; lastAt?: number }>({ sessionCount: 0 });
  /** 新请求会作废旧的响应，避免较慢的旧提示盖住刚拿到的提示。 */
  const sequence = useRef(0);
  /** 同一考点的连续答错次数；答对或换考点就清掉。 */
  const wrongStreaks = useRef(new Map<string, number>());
  const alive = useRef(true);
  const autoTried = useRef(false);

  // 一次渲染里读最新 props：请求是异步的，回调可能比父组件下一次渲染先到。
  const latest = useRef({
    enabled,
    examMode,
    view,
    learning,
    focused,
    dismissed,
    onDismiss,
    onAsk,
  });
  useEffect(() => {
    latest.current = {
      enabled,
      examMode,
      view,
      learning,
      focused,
      dismissed,
      onDismiss,
      onAsk,
    };
  });

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const deliver = useCallback(async (signal: TeacherSignal, payload: TeacherRequestPayload) => {
    const snapshot = latest.current;
    if (!snapshot.enabled || snapshot.examMode || snapshot.view?.screen === "exam") return;

    const now = Date.now();
    const state = {
      dismissed: snapshot.dismissed,
      sessionCount: budget.current.sessionCount,
      lastAt: budget.current.lastAt,
    };
    if (!budgetAllows(signal, state, now)) return;

    // 先记预算再请求：网络失败也算打扰过，避免失败后马上重试把提示刷屏。
    const remembered = rememberSignal(signal, state, now);
    budget.current = {
      sessionCount: remembered.sessionCount,
      lastAt: remembered.lastAt,
    };

    const ticket = ++sequence.current;

    const input: AssistInput = {
      trigger: signal.trigger,
      view: snapshot.view,
      learning: snapshot.learning,
    };
    if (payload.level !== undefined) input.level = payload.level;
    if (payload.question !== undefined) input.question = payload.question;
    if (payload.options !== undefined) input.options = payload.options;
    if (payload.concept !== undefined) input.concept = payload.concept;
    if (payload.elapsed_ms !== undefined) input.elapsed_ms = payload.elapsed_ms;
    if (payload.excerpt !== undefined) input.excerpt = payload.excerpt;

    try {
      const hint = await fetchAssist(input);
      if (!alive.current || ticket !== sequence.current) return;
      const text = hint?.trim();
      if (!text) return;
      const next = { key: signal.key, hint: text, trigger: signal.trigger };
      noticeRef.current = next;
      setNotice(next);
    } catch {
      // 主动提示失败了就当作老师这次没开口；不要把网络问题抛回做题流程。
    }
  }, []);

  const request = useCallback(
    async (trigger: AssistTrigger, payload: TeacherRequestPayload = {}) => {
      await deliver(
        { trigger, key: keyOf(trigger, payload.target), level: "inline", reason: "" },
        payload,
      );
    },
    [deliver],
  );

  const recordAnswer = useCallback(
    ({ concept, correct, question, options, target }: TeacherAnswerInput) => {
      const key = concept?.trim();
      if (!key) return;
      if (correct) {
        wrongStreaks.current.delete(key);
        return;
      }
      const streak = (wrongStreaks.current.get(key) ?? 0) + 1;
      wrongStreaks.current.set(key, streak);
      if (streak < 2) return;
      void deliver(
        {
          trigger: "repeated_wrong",
          key: keyOf("repeated_wrong", target ?? key),
          level: "card",
          reason: `同一考点连续答错 ${streak} 次`,
        },
        { target: target ?? key, concept: key, question, options },
      );
    },
    [deliver],
  );

  const consider = useCallback(
    (input: TeacherConsiderInput) => {
      const snapshot = latest.current;
      if (!snapshot.enabled) return;

      const signal = decideSignal({
        elapsedMs: input.elapsedMs ?? input.elapsed_ms,
        changes: input.changes,
        wrongStreak: input.wrongStreak,
        overdue: input.overdue,
        examDays: input.examDays,
        returningDays: input.returningDays,
        focused: Boolean(input.focused || snapshot.focused),
        examMode: Boolean(input.examMode || snapshot.examMode || snapshot.view?.screen === "exam"),
        target: input.target,
      });
      if (!signal) return;

      void deliver(signal, {
        target: input.target,
        level: input.level,
        question: input.question,
        options: input.options,
        concept: input.concept,
        elapsed_ms: input.elapsed_ms ?? input.elapsedMs,
        excerpt: input.excerpt,
      });
    },
    [deliver],
  );

  const dismissNotice = useCallback(() => {
    const current = noticeRef.current;
    if (!current) return;
    sequence.current += 1;
    noticeRef.current = null;
    setNotice(null);
    latest.current.onDismiss(current.key);
  }, []);

  const ask = useCallback((text: string) => {
    latest.current.onAsk(text);
  }, []);

  // 打开应用时最多自动请求一次。effect 先置 `autoTried` 再发请求：StrictMode 会挂载两次，
  // 第一次的请求照常完成，第二次直接跳过，不会提示两遍。
  useEffect(() => {
    if (!enabled || autoTried.current) return;
    const signal = decideSignal({
      overdue: learning?.overdue,
      examDays: learning?.exam_days_left,
      returningDays: returningDays ?? undefined,
      focused: focused || editingNow(),
      examMode: examMode || view?.screen === "exam",
    });
    if (!signal) return;
    autoTried.current = true;
    void deliver(signal, {});
  }, [enabled, examMode, focused, learning, returningDays, view, deliver]);

  const value = useMemo<TeacherApi>(
    () => ({ consider, request, recordAnswer, notice, dismissNotice, onAsk: ask }),
    [consider, request, recordAnswer, notice, dismissNotice, ask],
  );

  return <TeacherContext.Provider value={value}>{children}</TeacherContext.Provider>;
}
