import { StudyPanel } from "./StudyPanel";
import { App as AntApp, Alert, Button, Empty, Input, Popconfirm } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  type Bookmark,
  type BookmarkSource,
  NOTE_MAX,
  clearNotebook,
  deleteBookmark,
  fetchNotebookPage,
  isFileSource,
  fileSourceLocation,
  saveBookmarkNote,
} from "../lib/notebook";
import { DeleteButton, InlineEdit } from "./LearningControls";
import { LoadingBlock } from "./Loading";
import { Markdown } from "./Markdown";

const SEARCH_DELAY_MS = 300;
/** 读屏用的名字里带上摘录开头，区分多条收藏。 */
const LABEL_CHARS = 12;

interface NotebookPanelProps {
  open: boolean;
  onClose: () => void;
  /** 新开对话，把摘录当引用放进输入框。 */
  onAsk: (text: string) => void;
  /** 在短练开始前展示本次将使用的摘录与来源。 */
  onQuiz: (text: string, source?: BookmarkSource | null) => void;
  /** 切到来源会话并滚到那条消息。 */
  onOpenSource: (source: BookmarkSource) => void;
  /** 本机有没有这个会话；没有的来源只显示、不能跳。 */
  hasConversation: (id: string) => Promise<boolean>;
  /** AI 建议按某个考点找摘录：打开时预填搜索词。 */
  requestedQuery?: string;
  onQueryUsed?: () => void;
}

function Source({
  source,
  local,
  onOpen,
}: {
  source: BookmarkSource;
  local: boolean | undefined;
  onOpen: (source: BookmarkSource) => void;
}) {
  const label = `来自《${source.title}》`;
  const file = fileSourceLocation(source);
  if (local || file) {
    return (
      <Button type="link" className="bookmark-source" onClick={() => onOpen(source)}>
        {label}{file?.page && ` · 第 ${file.page} 页`}
      </Button>
    );
  }
  return (
    <span className="bookmark-source missing" title="这条来自另一台设备上的对话">
      {label}
      {local === false && "（另一台设备）"}
    </span>
  );
}

/** 超过这个长度的摘录默认收起，一屏里才能看到好几条。 */
const COLLAPSE_CHARS = 240;

function BookmarkText({ text, label }: { text: string; label: string }) {
  const long = text.length > COLLAPSE_CHARS;
  const [expanded, setExpanded] = useState(false);
  const collapsed = long && !expanded;
  return (
    <>
      <div className={collapsed ? "bookmark-text is-collapsed" : "bookmark-text"}>
        <Markdown final>{text}</Markdown>
      </div>
      {long && (
        <Button
          type="link"
          className="bookmark-toggle"
          aria-expanded={expanded}
          aria-label={`${expanded ? "收起" : "展开"}摘录：${label}`}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "收起" : "展开全文"}
        </Button>
      )}
    </>
  );
}

/** 接下一页时按 id 去重：中途新增 / 删除会让同一条跨页重复出现。 */
function appendPage(existing: Bookmark[], next: Bookmark[]): Bookmark[] {
  const seen = new Set(existing.map((item) => item.id));
  return [...existing, ...next.filter((item) => !seen.has(item.id))];
}

export function NotebookPanel({
  open,
  onClose,
  onAsk,
  onQuiz,
  onOpenSource,
  hasConversation,
  requestedQuery,
  onQueryUsed,
}: NotebookPanelProps) {
  const { message } = AntApp.useApp();
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [queryRequest, setQueryRequest] = useState<string>();
  const [items, setItems] = useState<Bookmark[]>();
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const [local, setLocal] = useState<Record<string, boolean>>({});
  const controller = useRef<AbortController>(undefined);
  const moreController = useRef<AbortController>(undefined);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(input.trim()), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [input]);

  // 和页签请求一样在渲染期对齐一次，避免多一轮空搜索；用完通知外面清掉请求。
  if (open && requestedQuery !== undefined && requestedQuery !== queryRequest) {
    setQueryRequest(requestedQuery);
    setInput(requestedQuery);
    setQuery(requestedQuery);
  } else if ((!open || requestedQuery === undefined) && queryRequest !== undefined) {
    setQueryRequest(undefined);
  }

  useEffect(() => {
    if (open && requestedQuery !== undefined) onQueryUsed?.();
  }, [open, requestedQuery, onQueryUsed]);

  /** 从头取第一页：换搜索词、打开面板、改过数据之后都走这里，列表和 total 一起换。 */
  const reload = useCallback(() => {
    controller.current?.abort();
    moreController.current?.abort();
    const current = new AbortController();
    controller.current = current;
    return fetchNotebookPage(query, 0, current.signal).then(
      (page) => {
        if (current.signal.aborted) return;
        setItems(page.items);
        setTotal(page.total);
        setHasMore(page.has_more);
        setFailed(false);
        setMoreFailed(false);
        setMoreBusy(false);
      },
      () => {
        if (!current.signal.aborted) setFailed(true);
      },
    );
  }, [query]);

  /** 往下接一页。失败只提示、不动已经显示的列表，再点一次就重试。 */
  const loadMore = useCallback(async () => {
    if (!items || !hasMore) return;
    moreController.current?.abort();
    const current = new AbortController();
    moreController.current = current;
    setMoreBusy(true);
    try {
      const page = await fetchNotebookPage(query, items.length, current.signal);
      if (current.signal.aborted) return;
      setItems((existing) => appendPage(existing ?? [], page.items));
      setTotal(page.total);
      setHasMore(page.has_more);
      setMoreFailed(false);
    } catch {
      if (!current.signal.aborted) setMoreFailed(true);
    } finally {
      if (moreController.current === current) {
        moreController.current = undefined;
        setMoreBusy(false);
      }
    }
  }, [items, hasMore, query]);

  useEffect(() => {
    if (!open) return;
    void reload();
    return () => {
      controller.current?.abort();
      moreController.current?.abort();
    };
  }, [open, reload]);

  useEffect(() => {
    const ids = new Set(
      (items ?? []).flatMap((item) =>
        item.source && !isFileSource(item.source) ? [item.source.conversation_id] : [],
      ),
    );
    let active = true;
    void Promise.all([...ids].map(async (id) => [id, await hasConversation(id)] as const)).then(
      (entries) => active && setLocal(Object.fromEntries(entries)),
    );
    return () => {
      active = false;
    };
  }, [items, hasConversation]);

  const change = useCallback(
    async (action: () => Promise<unknown>) => {
      try {
        await action();
      } catch (error) {
        void message.error(error instanceof Error ? error.message : "操作失败");
      }
      await reload();
    },
    [message, reload],
  );

  return (
    <StudyPanel
      open={open}
      onClose={onClose}
      title="笔记本"
      className="learning-drawer notebook-drawer"
      extra={
        items && items.length > 0 && !query ? (
          <Popconfirm
            title="清空笔记本？"
            description="收藏的摘录会全部删掉，无法恢复。"
            okText="清空"
            okButtonProps={{ danger: true }}
            cancelText="取消"
            onConfirm={() => void change(clearNotebook)}
          >
            <Button danger>清空</Button>
          </Popconfirm>
        ) : undefined
      }
    >
      <Input.Search
        allowClear
        aria-label="搜索笔记本"
        enterKeyHint="search"
        placeholder="搜索摘录、备注、来源"
        value={input}
        onChange={(event) => setInput(event.target.value)}
      />
      {!items ? (
        failed ? (
          <Alert
            type="error"
            showIcon
            title="无法读取笔记本，请确认后端已启动并开启了记忆功能。"
            action={
              <Button
                size="small"
                onClick={() => {
                  setFailed(false);
                  void reload();
                }}
              >
                重试
              </Button>
            }
          />
        ) : (
          <LoadingBlock className="learning-loading" />
        )
      ) : (
        <>
          {total > 0 && (
            <p className="bookmark-count">
              共 {total} 条{items.length < total ? `，已显示 ${items.length} 条` : ""}
            </p>
          )}
          {failed && (
            <Alert
              type="warning"
              showIcon
              title="刷新失败，显示的是上一次的数据。"
              action={
                <Button size="small" onClick={() => void reload()}>
                  重试
                </Button>
              }
            />
          )}
          {items.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={query ? "没有匹配的收藏" : "在对话里选中文字，点「收藏」，就会收进这里"}
            />
          ) : (
            <ul className="bookmark-list">
              {items.map((item) => {
                const label = Array.from(item.text.replace(/\s+/g, " ")).slice(0, LABEL_CHARS).join("");
                return (
                  <li key={item.id} className="bookmark">
                    <BookmarkText text={item.text} label={label} />
                    <InlineEdit
                      value={item.note}
                      placeholder="加一条备注"
                      maxLength={NOTE_MAX}
                      label={`备注：${label}`}
                      onSave={(note) => void change(() => saveBookmarkNote(item.id, note))}
                    />
                    <div className="bookmark-meta">
                      {item.source && (
                        <Source
                          source={item.source}
                          local={local[item.source.conversation_id]}
                          onOpen={onOpenSource}
                        />
                      )}
                      <span>{new Date(item.created_at).toLocaleDateString("zh-CN")}</span>
                    </div>
                    <div className="bookmark-actions">
                      <Button size="small" onClick={() => onAsk(item.text)}>
                        问问 AI
                      </Button>
                      <Button size="small" onClick={() => onQuiz(item.text, item.source)}>
                        考我这个
                      </Button>
                      <DeleteButton
                        label={`删除收藏：${label}`}
                        title="删除这条收藏？"
                        onConfirm={() => void change(() => deleteBookmark(item.id))}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {moreFailed && (
            <Alert type="warning" showIcon title="加载更多失败，再点一次「加载更多」重试。" />
          )}
          {hasMore && (
            <Button block className="bookmark-more" loading={moreBusy} onClick={() => void loadMore()}>
              加载更多
            </Button>
          )}
        </>
      )}
    </StudyPanel>
  );
}
