import type { UIMessage } from "ai";
import { useEffect, useRef, useState } from "react";

import type { FetchLike } from "../lib/backend";
import { answeredId, fetchSuggestions, recentTurns } from "../lib/suggest";

interface Options {
  /** 后端支持、偏好开着、而且是主会话时才为真。 */
  enabled: boolean;
  conversationId: string;
  messages: UIMessage[];
  status: string;
  request?: FetchLike;
}

/**
 * 回答结束后在后台问一次「学生接下来可能想问什么」。
 *
 * 结果按回答的消息 id 存：换了回答旧建议立刻不显示，新的一批回来再出现。
 * 失败、超时、被取消都静默——建议只是顺手给的，不该弹错或拖慢提问。
 */
export function useSuggestions({
  enabled,
  conversationId,
  messages,
  status,
  request,
}: Options) {
  const [shown, setShown] = useState<{ forId: string; items: string[] }>();
  /** 每条回答只问一次：重渲染、来回切页签都不重复花 token。 */
  const asked = useRef(new Set<string>());
  /** 挂载时已经答完的那条是历史，不该为它发请求（挂载时还在生成的照常问）。 */
  const baseline = useRef(answeredId(messages, status));
  const here = answeredId(messages, status);

  useEffect(() => {
    if (!enabled || !here || here === baseline.current || asked.current.has(here)) return;
    asked.current.add(here);
    const controller = new AbortController();
    void fetchSuggestions(conversationId, recentTurns(messages), controller.signal, request).then(
      (items) => {
        if (!controller.signal.aborted && items.length > 0) setShown({ forId: here, items });
      },
      () => {},
    );
    return () => controller.abort();
  }, [enabled, conversationId, here, messages, request]);

  return {
    items: enabled && shown && shown.forId === here ? shown.items : [],
    dismiss: () => setShown(undefined),
  };
}
