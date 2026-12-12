import type { UIMessage } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { ClassifyResult } from "../lib/classify";
import {
  type ChildAnchor,
  type ConversationGroup,
  type ConversationSummary,
  type HistoryStore,
  type SearchHit,
  type SearchOptions,
  openHistory,
} from "../lib/history";
import { textOf } from "../lib/messages";

/** 侧栏一次显示 20 条，滚到底再取下一页。 */
const PAGE_SIZE = 20;

/** 补分类一条接一条地跑，两条之间停一下：打开侧栏时不要一次打出一串模型请求。 */
const BACKFILL_DELAY_MS = 800;

/**
 * 分类失败（超时、旧后端没有 `/classify`）之后暂停补分类多久。
 * 不永久拉黑：下次打开应用会再试，后端补上接口后旧会话自然就分好组了。
 */
const CLASSIFY_BACKOFF_MS = 5 * 60 * 1000;

/** 后台判断一条会话属于哪个学科 / 考点。App 传 `classifyConversation`，测试传桩。 */
export type Classifier = (input: { text: string; title?: string }) => Promise<ClassifyResult | null>;

export interface UseHistoryOptions {
  /**
   * 传了才自动分组。不传就是原来的纯本地会话列表（分组完全不开，
   * 也就不会有任何后台请求）。
   */
  classify?: Classifier;
}

/** 会话里的第一条提问，作为分类的输入；只有图片的会话得到空串。 */
function firstQuestion(messages: UIMessage[]): string {
  const message = messages.find((entry) => entry.role === "user");
  return message ? textOf(message).trim() : "";
}

/**
 * 会话保存在本机 IndexedDB。存储不可用（隐私模式等）时列表为空，
 * 但聊天本身照常进行，只是关掉应用后记录会丢。
 */
export function useHistory({ classify }: UseHistoryOptions = {}) {
  const store: HistoryStore = useMemo(() => openHistory(), []);
  const [items, setItems] = useState<ConversationSummary[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  /** 第一次读 IndexedDB 是否已经结束（成功或失败）：侧栏据此决定显示骨架还是空状态。 */
  const [loaded, setLoaded] = useState(false);
  /** 已经加载到第几条，下一页从这里接着取。 */
  const loadedCount = useRef(0);
  const loading = useRef(false);
  /** 这一次打开应用已经试过分类的会话：同一条不重复问模型。 */
  const tried = useRef(new Set<string>());
  /** 同时只跑一个分类请求。 */
  const classifyBusy = useRef(false);
  /** 分类失败后的退避截止时间（内存里，不持久化）。 */
  const pausedUntil = useRef(0);
  /** 只是用来把补分类的循环再推一轮（成功、失败、窗口重新可见时）。 */
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    store
      .list({ limit: PAGE_SIZE + 1 })
      .then((page) => {
        if (!active) return;
        loadedCount.current = Math.min(page.length, PAGE_SIZE);
        setItems(page.slice(0, PAGE_SIZE));
        setHasMore(page.length > PAGE_SIZE);
        setLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        setItems([]);
        // 存储不可用时也算"读完了"：列表该显示真正的空状态，而不是一直转骨架。
        setLoaded(true);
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

  /**
   * 问一次后端并写回本机。整个流程都在后台：没有 loading、没有提示，
   * 失败就当没分过（下一次打开再试），绝不影响聊天和保存。
   */
  const classifyOne = useCallback(
    async (id: string, known?: { text: string; title?: string }) => {
      if (!classify || tried.current.has(id)) return;
      tried.current.add(id);
      classifyBusy.current = true;
      try {
        const meta = await store.get(id);
        // 子会话不进侧栏，不分；已经分好或试过的也不再问。
        if (!meta || meta.parentId || meta.anchor) return;
        if (meta.subject || meta.classifiedAt !== undefined) return;
        let text = known?.text ?? "";
        if (!text) {
          const stored = await store.load(id);
          text = stored ? firstQuestion(stored.messages) : "";
        }
        text = text.trim();
        // 只有图片、没有文字的提问没法靠文字判断，留成未分类。
        if (!text) return;
        const result = await classify({ text, title: known?.title ?? meta.title });
        if (!result) {
          pausedUntil.current = Date.now() + CLASSIFY_BACKOFF_MS;
          return;
        }
        const group: ConversationGroup = { subject: result.subject, topic: result.topic };
        const at = Date.now();
        await store.setGroup(id, group, at);
        // 局部更新：不重排整个列表，正在看的会话不会因为分类到达而跳走。
        setItems((current) =>
          current.map((item) => (item.id === id ? { ...item, ...group, classifiedAt: at } : item)),
        );
      } catch {
        // 后台的事，写不进去就算了。
      } finally {
        classifyBusy.current = false;
      }
    },
    [classify, store],
  );

  const save = useCallback(
    async (id: string, messages: UIMessage[]) => {
      // 空会话不落库，也不会因为变空而被删掉：删除只由用户发起。
      if (messages.length === 0) return;
      try {
        await store.save({ id, updatedAt: Date.now(), messages });
        await refresh();
      } catch {
        // 写不进去就算了，下一轮再试。
        return;
      }
      // 第一次助手回答存下来之后，在后台问一次学科 / 考点；每会话只试一次。
      if (classify && messages.some((message) => message.role === "assistant")) {
        void classifyOne(id, { text: firstQuestion(messages) });
      }
    },
    [store, refresh, classify, classifyOne],
  );

  const load = useCallback((id: string) => store.load(id), [store]);
  const has = useCallback((id: string) => store.has(id).catch(() => false), [store]);

  /** 主会话下挂着的子引用会话（BTW）。 */
  const children = useCallback((parentId: string) => store.children(parentId), [store]);

  /** 从某个文件开出来的子会话。 */
  const byFile = useCallback((fileId: string) => store.byFile(fileId), [store]);

  /**
   * 给已经加载出来、还没分组的会话补分类：一次一个、按最近更新排、只在窗口可见时跑。
   * 后端判不出来（旧后端 404）就退避一会儿，不在这一次打开里反复试。
   */
  useEffect(() => {
    if (!classify) return;
    const candidate = items.find((item) => !item.subject && !tried.current.has(item.id));
    if (!candidate || classifyBusy.current) return;
    const wait = pausedUntil.current - Date.now();
    if (wait > 0) {
      const timer = setTimeout(() => setTick((value) => value + 1), wait);
      return () => clearTimeout(timer);
    }
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    const timer = setTimeout(() => {
      void classifyOne(candidate.id).finally(() => setTick((value) => value + 1));
    }, BACKFILL_DELAY_MS);
    return () => clearTimeout(timer);
  }, [items, classify, classifyOne, tick]);

  // 窗口切回来时接着补（后台标签页里不发请求）。
  useEffect(() => {
    if (!classify || typeof document === "undefined") return;
    const onVisible = () => {
      if (document.visibilityState === "visible") setTick((value) => value + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [classify]);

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
        const children = await store.children(id);
        await store.remove(id);
        await refresh();
        return [id, ...children.map((child) => child.id)];
      } catch {
        return undefined;
      }
    },
    [store, refresh],
  );

  /** 置顶或取消置顶；置顶项会跳到列表最前，所以要重读。 */
  const pin = useCallback(
    async (id: string, pinned: boolean) => {
      try {
        await store.setPinned(id, pinned ? Date.now() : null);
        await refresh();
      } catch {
        // 同上。
      }
    },
    [store, refresh],
  );

  const search = useCallback(
    (query: string, options?: SearchOptions): Promise<SearchHit[]> => store.search(query, options),
    [store],
  );

  /** 清空本机保存的全部会话。 */
  const clear = useCallback(async () => {
    try {
      await store.clear();
      loadedCount.current = 0;
      tried.current.clear();
      setItems([]);
      setHasMore(false);
      return true;
    } catch {
      return false;
    }
  }, [store]);

  return {
    items,
    loaded,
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
    pin,
    search,
    remove,
    clear,
    // refresh 只在内部用：对外的增删改都会自己刷一次列表。
  };
}
