import { useCallback, useEffect, useRef, useState } from "react";

import type { ConversationSummary } from "../lib/history";

/**
 * 主会话下挂着的子会话。切会话后，上一个会话慢到的读取结果不能落到新会话上：
 * 读完时当前会话已经换了就丢掉。
 */
export function useChildSessions(
  parentId: string,
  load: (parentId: string) => Promise<ConversationSummary[]>,
) {
  const [state, setState] = useState<{ parentId: string; items: ConversationSummary[] }>(() => ({
    parentId,
    items: [],
  }));
  const currentId = useRef(parentId);

  useEffect(() => {
    currentId.current = parentId;
    let active = true;
    void load(parentId).then((items) => {
      if (active) setState({ parentId, items });
    });
    return () => {
      active = false;
    };
  }, [load, parentId]);

  /** 保存了一个子会话之后重读；`id` 是保存时它所属的主会话。 */
  const refresh = useCallback(
    async (id: string) => {
      const items = await load(id);
      if (currentId.current === id) setState({ parentId: id, items });
    },
    [load],
  );

  return { items: state.parentId === parentId ? state.items : [], refresh };
}
