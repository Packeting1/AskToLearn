import type { UIMessage } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  type ChildAnchor,
  type ConversationSummary,
  type HistoryStore,
  openHistory,
} from "../lib/history";

/** 侧栏一次显示 20 条，滚到底再取下一页。 */
const PAGE_SIZE = 20;

/**
 * 会话保存在本机 IndexedDB。存储不可用（隐私模式等）时列表为空，
 * 但聊天本身照常进行，只是关掉应用后记录会丢。
 */
export function useHistory() {
  const store: HistoryStore = useMemo(() => openHistory(), []);
  const [items, setItems] = useState<ConversationSummary[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  /** 已经加载到第几条，下一页从这里接着取。 */
  const loadedCount = useRef(0);
  const loading = useRef(false);

  useEffect(() => {
    let active = true;
    store
      .list({ limit: PAGE_SIZE + 1 })
      .then((page) => {
        if (!active) return;
        loadedCount.current = Math.min(page.length, PAGE_SIZE);
        setItems(page.slice(0, PAGE_SIZE));
        setHasMore(page.length > PAGE_SIZE);
      })
      .catch(() => {
        if (active) setItems([]);
      });
    return () => {
      active = false;
    };
  }, [store]);

  /** 重新读已经加载过的那几页，保存/重命名/删除后保持原来的滚动范围。 */
  const refresh = useCallback(async () => {
    try {
      const want = Math.max(PAGE_SIZE, loadedCount.current);
      const page = await store.list({ limit: want + 1 });
      loadedCount.current = Math.min(page.length, want);
      setItems(page.slice(0, want));
      setHasMore(page.length > want);
    } catch {
      // 读不出来就保持当前列表。
    }
  }, [store]);

  const loadMore = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    setLoadingMore(true);
    try {
      const page = await store.list({ offset: loadedCount.current, limit: PAGE_SIZE + 1 });
      const next = page.slice(0, PAGE_SIZE);
      loadedCount.current += next.length;
      setItems((current) => [...current, ...next]);
      setHasMore(page.length > PAGE_SIZE);
    } catch {
      // 下一页读失败时保持现状，再上拉会重试。
    } finally {
      loading.current = false;
      setLoadingMore(false);
    }
  }, [store]);

  const save = useCallback(
    async (id: string, messages: UIMessage[]) => {
      // 空会话不落库，也不会因为变空而被删掉：删除只由用户发起。
      if (messages.length === 0) return;
      try {
        await store.save({ id, updatedAt: Date.now(), messages });
        await refresh();
      } catch {
        // 写不进去就算了，下一轮再试。
      }
    },
    [store, refresh],
  );

  const load = useCallback((id: string) => store.load(id), [store]);
  const has = useCallback((id: string) => store.has(id).catch(() => false), [store]);

  /** 主会话下挂着的子引用会话（BTW）。 */
  const children = useCallback((parentId: string) => store.children(parentId), [store]);

  /** 从某个文件开出来的子会话。 */
  const byFile = useCallback((fileId: string) => store.byFile(fileId), [store]);

  /**
   * 保存子引用会话。第一次提问时才会真正建记录（`id` 是打开草稿时就定下的），
   * 所以只是点开引用面板、没提问的话不会留下空会话和气泡。
   * `messages` 是继承的前缀加上自己的，存储层会把前缀切掉。
   */
  const saveChild = useCallback(
    async (
      id: string,
      messages: UIMessage[],
      meta: { parentId?: string; anchor: ChildAnchor; contextCount: number },
    ) => {
      try {
        await store.save({ id, updatedAt: Date.now(), messages, ...meta });
      } catch {
        // 同上：写不进去就算了，不要冒成未处理的错误。
      }
    },
    [store],
  );

  const rename = useCallback(
    async (id: string, title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      try {
        await store.rename(id, trimmed);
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

  /** 清空本机保存的全部会话。 */
  const clear = useCallback(async () => {
    try {
      await store.clear();
      loadedCount.current = 0;
      setItems([]);
      setHasMore(false);
    } catch {
      // 同上。
    }
  }, [store]);

  return {
    items,
    hasMore,
    loadingMore,
    loadMore,
    save,
    load,
    has,
    children,
    byFile,
    saveChild,
    rename,
    remove,
    clear,
    // refresh 只在内部用：对外的增删改都会自己刷一次列表。
  };
}
