import { App as AntApp, Alert, Button, Drawer, Empty, Input, Popconfirm, Spin } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  type Bookmark,
  type BookmarkSource,
  NOTE_MAX,
  clearNotebook,
  deleteBookmark,
  fetchNotebook,
  isFileSource,
  saveBookmarkNote,
} from "../lib/notebook";
import { DeleteButton, InlineEdit } from "./LearningControls";
import { Markdown } from "./Markdown";

const SEARCH_DELAY_MS = 300;
/** 读屏用的名字里带上摘录开头，区分多条收藏。 */
const LABEL_CHARS = 12;

interface NotebookPanelProps {
  open: boolean;
  onClose: () => void;
  /** 新开对话，把摘录当引用放进输入框。 */
  onAsk: (text: string) => void;
  /** 新开对话并让 AI 围绕摘录出一道题。 */
  onQuiz: (text: string) => void;
  /** 切到来源会话并滚到那条消息。 */
  onOpenSource: (source: BookmarkSource) => void;
  /** 本机有没有这个会话；没有的来源只显示、不能跳。 */
  hasConversation: (id: string) => Promise<boolean>;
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
  if (isFileSource(source)) return <span className="bookmark-source">{label}</span>;
  if (local) {
    return (
      <Button type="link" className="bookmark-source" onClick={() => onOpen(source)}>
        {label}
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

export function NotebookPanel({
  open,
  onClose,
  onAsk,
  onQuiz,
  onOpenSource,
  hasConversation,
}: NotebookPanelProps) {
  const { message } = AntApp.useApp();
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<Bookmark[]>();
  const [failed, setFailed] = useState(false);
  const [local, setLocal] = useState<Record<string, boolean>>({});
  const controller = useRef<AbortController>(undefined);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(input.trim()), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [input]);

  const reload = useCallback(() => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    return fetchNotebook(query, current.signal).then(
      (next) => {
        if (current.signal.aborted) return;
        setItems(next);
        setFailed(false);
      },
      () => {
        if (!current.signal.aborted) setFailed(true);
      },
    );
  }, [query]);

  useEffect(() => {
    if (!open) return;
    void reload();
    return () => controller.current?.abort();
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
    <Drawer
      open={open}
      onClose={onClose}
      placement="right"
      size="min(480px, 100vw)"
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
        placeholder="搜索摘录、备注、来源"
        value={input}
        onChange={(event) => setInput(event.target.value)}
      />
      {!items ? (
        failed ? (
          <Alert type="error" showIcon title="无法读取笔记本，请确认后端已启动并开启了记忆功能。" />
        ) : (
          <Spin className="learning-loading" />
        )
      ) : (
        <>
          {failed && <Alert type="warning" showIcon title="刷新失败，显示的是上一次的数据。" />}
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
                    <div className="bookmark-text">
                      <Markdown final>{item.text}</Markdown>
                    </div>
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
                      <Button size="small" onClick={() => onQuiz(item.text)}>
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
        </>
      )}
    </Drawer>
  );
}
