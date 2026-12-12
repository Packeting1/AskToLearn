import { DownloadOutlined, MoreOutlined } from "@ant-design/icons";
import { StudyPanel } from "./StudyPanel";
import { App as AntApp, Alert, Button, Checkbox, Dropdown, Empty, Input } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  type Bookmark,
  type BookmarkSource,
  COMPARE_LIMIT,
  NOTE_MAX,
  PAGE_SIZE,
  comparePrompt,
  notebookMarkdown,
  readNotebook,
  clearNotebook,
  deleteBookmark,
  fetchNotebookPage,
  isFileSource,
  fileSourceLocation,
  saveBookmarkNote,
} from "../lib/notebook";
import { localDate } from "../lib/plan";
import { describeSave, saveFile } from "../lib/saveFile";
import { DeleteButton, InlineEdit } from "./LearningControls";
import { Loading, LoadingBlock } from "./Loading";
import { Markdown } from "./Markdown";

const SEARCH_DELAY_MS = 300;
/** 读屏用的名字里带上摘录开头，区分多条收藏。 */
const LABEL_CHARS = 12;

interface NotebookPanelProps {
  open: boolean;
  onClose: () => void;
  /** 新开对话，把摘录当引用放进输入框。 */
  onAsk: (text: string) => void;
  onCompare?: (text: string) => void;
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
  onCompare,
  onQuiz,
  onOpenSource,
  hasConversation,
  requestedQuery,
  onQueryUsed,
}: NotebookPanelProps) {
  const { message, modal } = AntApp.useApp();
  const [selection, setSelection] = useState<Bookmark[]>();
  const [exporting, setExporting] = useState(false);
  const [pending, setPending] = useState(0);
  const [unsaved, setUnsaved] = useState<Record<number, string>>({});
  const [revision, setRevision] = useState(0);
  const windowSize = useRef(PAGE_SIZE);
  const searchRef = useRef<HTMLDivElement>(null);
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [queryRequest, setQueryRequest] = useState<string>();
  const [loadedQuery, setLoadedQuery] = useState<string>();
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

  // 保留翻过的页和原来的列表节点。搜索范围改变时才回到开头。
  useEffect(() => {
    windowSize.current = PAGE_SIZE;
    const body = searchRef.current?.closest(".study-panel-body");
    if (body) body.scrollTop = 0;
  }, [query]);

  const reload = useCallback(() => {
    controller.current?.abort();
    moreController.current?.abort();
    const current = new AbortController();
    controller.current = current;
    return readNotebook(query, windowSize.current, current.signal).then(
      (page) => {
        if (current.signal.aborted) return;
        setLoadedQuery(query);
        setItems(page.items);
        setTotal(page.total);
        setHasMore(page.has_more);
        setFailed(false);
        setMoreFailed(false);
        setMoreBusy(false);
      },
      () => {
        if (!current.signal.aborted) {
          setFailed(true);
          setMoreBusy(false);
        }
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
      windowSize.current = items.length + page.items.length;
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
  }, [open, reload, revision]);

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

  async function change(action: () => Promise<unknown>) {
    setPending((n) => n + 1);
    try {
      await action();
      setRevision((n) => n + 1);
      return true;
    } catch (error) {
      void message.error(error instanceof Error ? error.message : "操作失败");
      return false;
    } finally {
      setPending((n) => n - 1);
    }
  }

  async function saveNote(id: number, note: string) {
    const saved = await change(() => saveBookmarkNote(id, note));
    setUnsaved((previous) => {
      const next = { ...previous };
      if (saved) delete next[id];
      else next[id] = note;
      return next;
    });
  }

  async function exportNotes() {
    setExporting(true);
    try {
      const page = await readNotebook(query, Infinity);
      if (!page.items.length) throw new Error("当前没有可导出的笔记");
      const notes = page.items.map((item) => item.id in unsaved ? { ...item, note: unsaved[item.id] } : item);
      const blob = new Blob([notebookMarkdown(notes)], { type: "text/markdown;charset=utf-8" });
      const now = new Date();
      const time = now.toTimeString().slice(0, 8).replace(/:/g, "");
      const result = await saveFile(blob, `学习笔记-${localDate(now)}-${time}.md`);
      if (result.status === "saved") void message.success(describeSave(result));
    } catch (error) {
      void message.error(error instanceof Error ? error.message : "导出失败，请重试");
    } finally {
      setExporting(false);
    }
  }

  const ready = loadedQuery === query && input.trim() === query && !failed && !pending;

  return (
    <StudyPanel
      open={open}
      onClose={onClose}
      title="笔记本"
      className="learning-drawer notebook-drawer"
      extra={
        selection && onCompare ? (
          <>
            <Button type="text" onClick={() => setSelection(undefined)}>取消</Button>
            <Button type="primary" disabled={selection.length < 2} onClick={() => {
              onCompare(comparePrompt(selection));
              setSelection(undefined);
            }}>预览提问 · {selection.length}/{COMPARE_LIMIT}</Button>
          </>
        ) : items?.length ? (
          <>
            {onCompare && <Button type="text" onClick={() => setSelection([])}>AI 辨析</Button>}
            <Button
              icon={exporting ? <Loading /> : <DownloadOutlined />}
              disabled={!ready || exporting}
              aria-busy={exporting}
              onClick={() => void exportNotes()}
              title={`导出${query ? "搜索结果" : "全部笔记"}为 Markdown`}
            >导出 {total} 条</Button>
            {!query && !input.trim() && (
              <Dropdown trigger={["click"]} menu={{ items: [{
                key: "clear", danger: true, label: "清空笔记本",
                onClick: () => modal.confirm({
                  title: "清空笔记本？",
                  content: "收藏的摘录会全部删掉，无法恢复。",
                  okText: "清空", cancelText: "取消", autoFocusButton: "cancel",
                  okButtonProps: { danger: true },
                  onOk: () => void change(clearNotebook),
                }),
              }] }}>
                <Button type="text" icon={<MoreOutlined />} aria-label="笔记本更多操作" />
              </Dropdown>
            )}
          </>
        ) : undefined
      }
    >
      {selection && (
        <div className="compare-help">
          选 2–3 段容易混淆的摘录，可跨搜索选择。每段取前 1500 字，备注和来源留在笔记本。预览后由你发送。
          <div className="compare-picked">
            {selection.map((item) => (
              <Button
                key={item.id}
                aria-label={`移除摘录：${item.text.slice(0, LABEL_CHARS)}`}
                onClick={() => setSelection(selection.filter((entry) => entry.id !== item.id))}
              >
                {item.text.slice(0, LABEL_CHARS)} ×
              </Button>
            ))}
          </div>
        </div>
      )}
      <div ref={searchRef}>
        <Input.Search
          allowClear
          aria-label="搜索笔记本"
          enterKeyHint="search"
          placeholder="搜索摘录、备注、来源"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onSearch={(value) => setQuery(value.trim())}
        />
      </div>
      {!items || loadedQuery !== query ? (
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
                const selected = selection?.some((entry) => entry.id === item.id);
                return (
                  <li key={item.id} className={`bookmark${selected ? " is-selected" : ""}`}>
                    {selection && (
                      <Checkbox
                        checked={selected}
                        disabled={selection.length >= COMPARE_LIMIT && !selected}
                        aria-label={`选择摘录：${label}`}
                        onChange={(event) => setSelection(event.target.checked ? [...selection, item] :
                          selection.filter((entry) => entry.id !== item.id))}
                      >{selected ? "已加入辨析" : "加入辨析"}</Checkbox>
                    )}
                    <BookmarkText text={item.text} label={label} />
                    <InlineEdit
                      value={unsaved[item.id] ?? item.note}
                      placeholder="加一条备注"
                      maxLength={NOTE_MAX}
                      label={`备注：${label}`}
                      onSave={(note) => void saveNote(item.id, note)}
                    />
                    {item.id in unsaved && (
                      <Alert type="warning" title="备注尚未保存" action={
                        <Button onClick={() => void saveNote(item.id, unsaved[item.id])}>重试保存</Button>
                      } />
                    )}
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
                    {!selection && <div className="bookmark-actions">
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
                    </div>}
                  </li>
                );
              })}
            </ul>
          )}
          {moreFailed && (
            <Alert type="warning" showIcon title="加载更多失败，再点一次「加载更多」重试。" />
          )}
          {hasMore && (
            <Button block className="bookmark-more" disabled={!ready || moreBusy} icon={moreBusy && <Loading />} onClick={() => void loadMore()}>
              加载更多
            </Button>
          )}
        </>
      )}
    </StudyPanel>
  );
}
