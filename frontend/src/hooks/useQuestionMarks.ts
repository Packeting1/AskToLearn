import { useCallback, useEffect, useRef, useState } from "react";

import { type MarkKind, fetchMarks, setMark } from "../lib/bank";

/** 题目标记：面板打开时取一次，改完就地更新，不再整份重取。 */
export function useQuestionMarks(active: boolean) {
  const [marks, setMarks] = useState<Record<string, MarkKind>>({});
  const [failed, setFailed] = useState(false);
  // 连点时以服务端为准会把状态折回去，所以请求按题目串行。
  const pending = useRef(new Map<string, Promise<void>>());

  const reload = useCallback((signal?: AbortSignal) => {
    return fetchMarks({}, signal).then(
      (list) => {
        if (signal?.aborted) return;
        setMarks(Object.fromEntries(list.map((mark) => [mark.question_id, mark.kind])));
        setFailed(false);
      },
      () => {
        if (!signal?.aborted) setFailed(true);
      },
    );
  }, []);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void reload(controller.signal);
    return () => controller.abort();
  }, [active, reload]);

  /** 点同一个标记就是取消；返回这次之后的标记（null 表示已清掉）。 */
  const toggle = useCallback(
    async (questionId: string, kind: MarkKind): Promise<MarkKind | null> => {
      const next = marks[questionId] === kind ? null : kind;
      await pending.current.get(questionId);
      const request = setMark(questionId, next).then(() => {
        setMarks((current) => {
          const copy = { ...current };
          if (next === null) delete copy[questionId];
          else copy[questionId] = next;
          return copy;
        });
      });
      pending.current.set(
        questionId,
        request.catch(() => undefined),
      );
      await request;
      return next;
    },
    [marks],
  );

  return { marks, failed, toggle, reload };
}
