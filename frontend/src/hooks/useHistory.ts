import type { UIMessage } from "ai";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  type ConversationSummary,
  type HistoryStore,
  deriveTitle,
  openHistory,
} from "../lib/history";

/**
 * 会话保存在本机 IndexedDB。存储不可用（隐私模式等）时列表为空，
 * 但聊天本身照常进行，只是关掉应用后记录会丢。
 */
export function useHistory() {
  const store: HistoryStore = useMemo(() => openHistory(), []);
  const [items, setItems] = useState<ConversationSummary[]>([]);

  const refresh = useCallback(async () => {
    try {
      setItems(await store.list());
    } catch {
      setItems([]);
    }
  }, [store]);

  useEffect(() => {
    let active = true;
    store
      .list()
      .then((next) => {
        if (active) setItems(next);
      })
      .catch(() => {
        if (active) setItems([]);
      });
    return () => {
      active = false;
    };
  }, [store]);

  const save = useCallback(
    async (id: string, messages: UIMessage[]) => {
      try {
        if (messages.length === 0) await store.remove(id);
        else
          await store.save({
            id,
            title: deriveTitle(messages),
            updatedAt: Date.now(),
            messages,
          });
        await refresh();
      } catch {
        // 写不进去就算了，下一轮再试。
      }
    },
    [store, refresh],
  );

  const load = useCallback((id: string) => store.load(id), [store]);

  const rename = useCallback(
    async (id: string, title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      try {
        const stored = await store.load(id);
        if (stored) await store.save({ ...stored, title: trimmed, updatedAt: Date.now() });
        await refresh();
      } catch {
        // 同上。
      }
    },
    [store, refresh],
  );

  const remove = useCallback(
    async (id: string) => {
      try {
        await store.remove(id);
        await refresh();
      } catch {
        // 同上。
      }
    },
    [store, refresh],
  );

  return { items, save, load, rename, remove, refresh };
}
