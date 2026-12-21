import {
  BookOutlined,
  CloseOutlined,
  DeleteOutlined,
  DownOutlined,
  EditOutlined,
  LineChartOutlined,
  LogoutOutlined,
  PlusOutlined,
  PushpinFilled,
  PushpinOutlined,
  ReadOutlined,
  SearchOutlined,
  SettingOutlined,
  SolutionOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { Conversations, type ConversationItemType } from "@ant-design/x";
import { App as AntApp, Button, Dropdown, Empty, Input, type MenuProps } from "antd";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Loading, Skeleton, SkeletonGroup } from "./Loading";
import "../styles/conversation-search.css";
import {
  UNCLASSIFIED_KEY,
  UNCLASSIFIED_LABEL,
  groupConversations,
  groupKeysOf,
  loadCollapsed,
  saveCollapsed,
  subjectKey,
  topicKey,
} from "../lib/conversationGroups";
import { discardDrafts, listDrafts } from "../lib/drafts";
import type { ConversationSummary, SearchHit, SearchOptions } from "../lib/history";
import { includesFold, normalizeQuery, snippetAround, splitHighlight } from "../lib/search";

/** 停止输入这么久才开始搜：搜正文要逐条读 IndexedDB，边打字边搜太浪费。 */
const SEARCH_DEBOUNCE_MS = 250;

/** 骨架条的宽度交错开，看起来像一串长度不同的会话标题，而不是表格。 */
const HISTORY_SKELETON_WIDTHS = ["78%", "62%", "86%", "54%", "72%", "66%"];

function Highlighted({ text, query }: { text: string; query: string }): ReactNode {
  return splitHighlight(text, query).map((part, index) =>
    part.hit ? <mark key={index}>{part.text}</mark> : part.text,
  );
}

interface ConversationPanelProps {
  /** 侧栏抽屉是否打开；收起时把搜索状态也收回去，下次打开回到默认布局。 */
  open?: boolean;
  items: ConversationSummary[];
  activeId: string;
  hasMore: boolean;
  loadingMore: boolean;
  /** IndexedDB 第一次读完没有；没读完时显示骨架，别先闪一下「还没有历史会话」。 */
  loaded?: boolean;
  /** 后端能力还没返回：底部入口先用等高占位行撑住，避免从 1 行突然变成 4 行。 */
  entrancesPending?: boolean;
  onNew: () => void;
  onResumeDraft?: (id: string, quote?: string) => void;
  onSelect: (id: string, messageId?: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  /** 置顶或取消置顶；不传就没有这个菜单项。 */
  onPin?: (id: string, pinned: boolean) => void;
  /** 搜标题和消息文字；不传就不显示搜索框。 */
  onSearch?: (query: string, options?: SearchOptions) => Promise<SearchHit[]>;
  onOpenSettings: () => void;
  onLoadMore: () => void;
  /** 后端开了记忆才显示"我的学习"；`dueCount` 是到期待复习的知识点数，显示成徽标。 */
  learning?: { dueCount: number; onOpen: () => void };
  /** 同一个开关下的"笔记本"（收藏的摘录）。 */
  onOpenNotebook?: () => void;
  /** 导入了题库才有"真题"。 */
  onOpenBank?: () => void;
  /** 侧栏最上面的个人资料行。 */
  profile?: {
    initial: string;
    title: string;
    subtitle: string;
    /** 后端头像地址；没有时退回 `initial` 字母头像。 */
    avatarSrc?: string;
    onOpen: () => void;
  };
  /** 退出当前账号（放在头像菜单底部）。 */
  onLogout?: () => void;
}

export function ConversationPanel({
  open = true,
  items,
  activeId,
  hasMore,
  loadingMore,
  loaded = true,
  entrancesPending = false,
  onNew,
  onResumeDraft,
  onSelect,
  onRename,
  onDelete,
  onPin,
  onSearch,
  onOpenSettings,
  onLoadMore,
  learning,
  onOpenNotebook,
  onOpenBank,
  profile,
  onLogout,
}: ConversationPanelProps) {
  const { modal } = AntApp.useApp();
  const [drafts, setDrafts] = useState(() => listDrafts());
  const [allDrafts, setAllDrafts] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  // 分组：已经加载出来的会话按「学科 → 考点」拆开；一条都没分类时退回原来的「最近」列表。
  const groups = useMemo(() => groupConversations(items), [items]);
  // 折叠状态只记"收起了哪些组"，存 localStorage，不引入额外依赖。
  const [collapsed, setCollapsed] = useState<string[]>(() => loadCollapsed());
  const collapsedSet = useMemo(() => new Set(collapsed), [collapsed]);
  const expandedOnce = useRef<string | null>(null);

  /** 搜索框默认收起，只在新对话旁边留一颗搜索按钮。 */
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  /** 搜索失败后点「重试」：不动关键词，只让上面那个 effect 再跑一次。 */
  const [searchTry, setSearchTry] = useState(0);
  const needle = normalizeQuery(query);
  const unsent = drafts.filter((draft) => draft.standalone === true && draft.id !== activeId &&
    (!needle || includesFold(draft.text, needle)));
  const searching = onSearch !== undefined && needle !== "";
  /** 带着它对应的关键词存，关键词一变就知道手里的结果是过期的、还在等新的。 */
  const [found, setFound] = useState<{ query: string; hits: SearchHit[]; failed: boolean }>();

  useEffect(() => {
    if (!onSearch || !needle) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      onSearch(needle, { signal: controller.signal }).then(
        (hits) => {
          if (!controller.signal.aborted) setFound({ query: needle, hits, failed: false });
        },
        () => {
          if (!controller.signal.aborted) setFound({ query: needle, hits: [], failed: true });
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [needle, onSearch, searchTry]);

  const toggle = useCallback((key: string) => {
    setCollapsed((current) => {
      const next = current.includes(key)
        ? current.filter((entry) => entry !== key)
        : [...current, key];
      saveCollapsed(next);
      return next;
    });
  }, []);

  // 当前会话所在的学科 / 考点一定展开——切会话或分类刚到达时都适用；
  // 但用户自己收起之后不再强行掰开（同一个位置只自动展开一次）。
  useEffect(() => {
    const item = items.find((entry) => entry.id === activeId);
    const keys = groupKeysOf(item);
    if (keys.length === 0) return;
    const stamp = `${activeId}|${keys.join("|")}`;
    if (expandedOnce.current === stamp) return;
    expandedOnce.current = stamp;
    setCollapsed((current) => {
      const next = current.filter((key) => !keys.includes(key));
      if (next.length === current.length) return current;
      saveCollapsed(next);
      return next;
    });
  }, [activeId, items]);

  // 一页没撑满侧栏时没有滚动条，用户没法上拉，先补到能滚为止。
  // 不依赖 loadingMore：读失败后它会变回 false，依赖它就会没完没了地重试（onLoadMore 自己防重入）。
  useEffect(() => {
    const element = listRef.current;
    if (!element || !hasMore || searching) return;
    if (element.scrollHeight <= element.clientHeight + 8) onLoadMore();
  }, [items.length, hasMore, onLoadMore, searching]);

  function closeSearch() {
    setSearchOpen(false);
    setQuery("");
    setFound(undefined);
  }

  /** 头像菜单：账号相关入口都收在这里，底部不再摆一排按钮。 */
  function footerMenu(): MenuProps["items"] {
    const items: NonNullable<MenuProps["items"]> = [];
    if (profile) {
      items.push(
        { key: "profile", icon: <UserOutlined />, label: "个人资料", onClick: profile.onOpen },
        { type: "divider" },
      );
    }
    if (learning) {
      items.push({
        key: "learning",
        icon: <LineChartOutlined />,
        label: learning.dueCount > 0 ? `我的学习 · ${learning.dueCount} 个到期` : "我的学习",
        onClick: learning.onOpen,
      });
    }
    if (onOpenNotebook) {
      items.push({ key: "notebook", icon: <BookOutlined />, label: "笔记本", onClick: onOpenNotebook });
    }
    if (onOpenBank) {
      items.push({ key: "bank", icon: <SolutionOutlined />, label: "真题", onClick: onOpenBank });
    }
    items.push({ key: "settings", icon: <SettingOutlined />, label: "设置", onClick: onOpenSettings });
    if (onLogout) {
      items.push(
        { type: "divider" },
        { key: "logout", icon: <LogoutOutlined />, label: "退出登录", onClick: onLogout },
      );
    }
    return items;
  }

  function avatarNode() {
    if (!profile) return null;
    return profile.avatarSrc ? (
      <span className="profile-avatar profile-avatar-image">
        <img src={profile.avatarSrc} alt="" draggable={false} />
      </span>
    ) : (
      <span className="profile-avatar">{profile.initial}</span>
    );
  }

  // 抽屉收起（选会话、点遮罩、开新对话）时搜索也一起收起；下次打开不带着旧关键词。
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setDrafts(listDrafts());
      setAllDrafts(false);
    } else {
      setSearchOpen(false);
      setQuery("");
      setFound(undefined);
    }
  }

  function askRename(item: ConversationItemType) {
    const current = items.find((entry) => entry.id === item.key)?.title ?? "";
    let next = current;
    modal.confirm({
      title: "重命名会话",
      centered: true,
      okText: "保存",
      cancelText: "取消",
      content: (
        <Input
          defaultValue={current}
          maxLength={60}
          autoFocus
          onChange={(event) => {
            next = event.target.value;
          }}
        />
      ),
      onOk: () => {
        if (next.trim()) onRename(String(item.key), next.trim());
      },
    });
  }

  function askDelete(item: ConversationItemType) {
    const title = items.find((entry) => entry.id === item.key)?.title ?? "这条会话";
    modal.confirm({
      title: "删除会话？",
      centered: true,
      content: `“${title}”只保存在这台设备上，会话和里面的消息会一起删掉，无法恢复。`,
      okText: "删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: () => onDelete(String(item.key)),
    });
  }

  /** 一屏会话行；点击、当前选中、重命名和删除都和原来一模一样。 */
  function conversationList(list: ConversationSummary[]) {
    return (
      <Conversations
        activeKey={activeId}
        items={list.map((item) => ({
          key: item.id,
          label: drafts.some((draft) => draft.id === item.id) ? `草稿 · ${item.title}` : item.title,
          ...(item.pinned !== undefined ? { icon: <PushpinFilled className="pin-mark" /> } : {}),
        }))}
        onActiveChange={(key) => onSelect(String(key))}
        menu={(item) => ({
          items: [
            ...(onPin
              ? [
                  items.find((entry) => entry.id === item.key)?.pinned !== undefined
                    ? { key: "unpin", label: "取消置顶", icon: <PushpinOutlined /> }
                    : { key: "pin", label: "置顶", icon: <PushpinOutlined /> },
                ]
              : []),
            { key: "rename", label: "重命名", icon: <EditOutlined /> },
            { key: "delete", label: "删除", icon: <DeleteOutlined />, danger: true },
          ],
          onClick: ({ key, domEvent }) => {
            domEvent.stopPropagation();
            if (key === "pin" || key === "unpin") onPin?.(String(item.key), key === "pin");
            else if (key === "rename") askRename(item);
            else if (key === "delete") askDelete(item);
          },
        })}
      />
    );
  }

  /** 分组头：整行一个按钮，键盘可达、44pt 命中，`aria-expanded` 跟着展开状态走。 */
  function groupHeader(options: {
    text: string;
    count: number;
    open: boolean;
    onToggle: () => void;
    kind: "subject" | "topic";
  }) {
    return (
      <button
        type="button"
        className={options.kind === "subject" ? "group-header" : "topic-header"}
        aria-expanded={options.open}
        onClick={options.onToggle}
      >
        <span className={`group-chevron${options.open ? " open" : ""}`} aria-hidden="true">
          ›
        </span>
        <span className="group-label">{options.text}</span>
        {options.kind === "topic" ? (
          // 考点标题写成「考点 · N」，跟着名字走而不是靠右，和学科头上的数量区分开。
          <span className="topic-count">· {options.count}</span>
        ) : (
          <span className="group-count">{options.count}</span>
        )}
      </button>
    );
  }

  function searchResults() {
    if (found?.query !== needle) {
      return (
        <div className="search-status" role="status">
          <Loading size={16} />
        </div>
      );
    }
    if (found.failed) {
      return (
        <div className="search-status" role="status">
          搜索失败了，稍后再试
          <Button
            type="link"
            size="small"
            className="search-retry"
            onClick={() => {
              // 先回到「等结果」的菊花，别让失败文案在重试期间一直挂着。
              setFound(undefined);
              setSearchTry((n) => n + 1);
            }}
          >
            重试
          </Button>
        </div>
      );
    }
    if (found.hits.length === 0) {
      return <p className="search-status">没有找到包含“{needle}”的会话</p>;
    }
    return (
      <ul className="search-results" aria-label="搜索结果">
        {found.hits.map((hit) => (
          <li key={hit.id}>
            <button
              type="button"
              className={`search-hit${hit.id === activeId ? " active" : ""}`}
              onClick={() =>
                onSelect(hit.target?.conversationId ?? hit.id, hit.target?.messageId)
              }
            >
              <span className="search-hit-title">
                {hit.pinned !== undefined && <PushpinFilled className="pin-mark" />}
                <Highlighted text={hit.title} query={needle} />
              </span>
              {hit.snippet && (
                <span className="search-hit-snippet">
                  {hit.target && hit.target.conversationId !== hit.id && "顺便一提 · "}
                  <Highlighted text={hit.snippet} query={needle} />
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="sidebar-inner">
      <div className="brand">
        <ReadOutlined className="brand-icon" />
        <span>AskToLearn</span>
      </div>

      <div className="sidebar-top">
        <Button
          className={searchOpen ? "sidebar-new sidebar-new-compact" : "sidebar-new"}
          icon={<PlusOutlined />}
          aria-label="新对话"
          onClick={onNew}
        >
          {!searchOpen && "新对话"}
        </Button>
        {onSearch && !searchOpen && (
          <Button
            type="text"
            className="sidebar-search-toggle"
            icon={<SearchOutlined />}
            aria-label="搜索会话"
            title="搜索会话"
            onClick={() => setSearchOpen(true)}
          />
        )}
        {onSearch && searchOpen && (
          <Input
            className="sidebar-search is-inline"
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            prefix={<SearchOutlined />}
            suffix={
              <Button
                type="text"
                size="small"
                className="sidebar-search-close"
                icon={<CloseOutlined />}
                aria-label="关闭搜索"
                onClick={closeSearch}
              />
            }
            placeholder="搜索会话"
            aria-label="搜索会话"
            enterKeyHint="search"
            maxLength={100}
          />
        )}
      </div>

      <div
        className="conversation-list"
        ref={listRef}
        onScroll={(event) => {
          const element = event.currentTarget;
          // 滚到底部再取下一页；离底 80px 时提前加载，滚动不会顿一下。
          if (
            hasMore &&
            !loadingMore &&
            !searching &&
            element.scrollHeight - element.scrollTop - element.clientHeight < 80
          ) {
            onLoadMore();
          }
        }}
      >
        {onResumeDraft && unsent.length > 0 && (
          <section aria-label="未发送草稿">
            <p className="sidebar-section-title">未发送草稿 · {unsent.length}</p>
            {unsent.slice(0, allDrafts || searching ? undefined : 2).map((draft) => (
              <div key={draft.id} className="draft-row">
                <button type="button" className="search-hit" onClick={() => onResumeDraft(draft.id, draft.quote)}>
                  <span className="search-hit-title"><Highlighted text={snippetAround(draft.text, needle) ?? draft.text.trim().slice(0, 100)} query={needle} /></span>
                  <span className="search-hit-snippet">
                    {new Date(draft.at).toLocaleDateString("zh-CN")} · 本机{draft.quote && " · 含引用"}
                  </span>
                </button>
                <Button type="text" icon={<DeleteOutlined />} aria-label={`删除草稿：${draft.text.slice(0, 12)}`}
                  onClick={() => modal.confirm({
                    title: "删除这条草稿？",
                    content: draft.text.slice(0, 80),
                    okText: "删除",
                    cancelText: "取消",
                    okButtonProps: { danger: true },
                    autoFocusButton: "cancel",
                    onOk: () => {
                      discardDrafts([draft.id]);
                      setDrafts(listDrafts());
                    },
                  })}
                />
              </div>
            ))}
            {!searching && unsent.length > 2 && (
              <Button block type="text" aria-expanded={allDrafts} onClick={() => setAllDrafts(!allDrafts)}>
                {allDrafts ? "收起草稿" : `查看其余 ${unsent.length - 2} 条草稿`}
              </Button>
            )}
          </section>
        )}
        {searching ? (
          searchResults()
        ) : !loaded ? (
          <SkeletonGroup label="正在加载历史会话" className="conversation-skeleton">
            {HISTORY_SKELETON_WIDTHS.map((width) => (
              <div className="conversation-skeleton-row" key={width}>
                <Skeleton width={width} />
              </div>
            ))}
          </SkeletonGroup>
        ) : items.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有历史会话" />
        ) : (
          <>
            {groups.pinned.length > 0 && (
              <>
                <p className="sidebar-section-title">置顶</p>
                {conversationList(groups.pinned)}
              </>
            )}
            {groups.classified ? (
              <div className="conversation-groups">
                {groups.subjects.map((group) => {
                  const key = subjectKey(group.subject);
                  const open = !collapsedSet.has(key);
                  return (
                    <div className="conversation-group" key={key}>
                      {groupHeader({
                        text: group.label,
                        count: group.count,
                        open,
                        onToggle: () => toggle(key),
                        kind: "subject",
                      })}
                      {open && (
                        <div className="group-body">
                          {group.topics.map((topic) => {
                            const topicOpen = !collapsedSet.has(
                              topicKey(group.subject, topic.topic),
                            );
                            return (
                              <div className="topic-group" key={topicKey(group.subject, topic.topic)}>
                                {groupHeader({
                                  text: topic.label,
                                  count: topic.items.length,
                                  open: topicOpen,
                                  onToggle: () => toggle(topicKey(group.subject, topic.topic)),
                                  kind: "topic",
                                })}
                                {topicOpen && conversationList(topic.items)}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
                {groups.unclassified.length > 0 && (
                  <div className="conversation-group">
                    {groupHeader({
                      text: UNCLASSIFIED_LABEL,
                      count: groups.unclassified.length,
                      open: !collapsedSet.has(UNCLASSIFIED_KEY),
                      onToggle: () => toggle(UNCLASSIFIED_KEY),
                      kind: "subject",
                    })}
                    {!collapsedSet.has(UNCLASSIFIED_KEY) && conversationList(groups.unclassified)}
                  </div>
                )}
              </div>
            ) : (
              groups.unclassified.length > 0 && (
                <>
                  <p className="sidebar-section-title">最近</p>
                  {conversationList(groups.unclassified)}
                </>
              )
            )}
            {(hasMore || loadingMore) && (
              <div className="load-more">
                {loadingMore ? (
                  <Loading size={16} />
                ) : (
                  <Button type="text" size="small" onClick={onLoadMore}>
                    上拉查看更多
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </div>

      <div className="sidebar-footer" aria-busy={entrancesPending || undefined}>
        {profile && (
          <div className="sidebar-profile">
            <Dropdown menu={{ items: footerMenu() }} trigger={["click"]} placement="topLeft">
              <button type="button" className="sidebar-avatar-button" aria-label="打开账号菜单">
                {avatarNode()}
              </button>
            </Dropdown>
            <button type="button" className="sidebar-profile-text" onClick={profile.onOpen}>
              <span className="sidebar-profile-title">{profile.title}</span>
              <span className="sidebar-profile-sub">{profile.subtitle}</span>
            </button>
            <DownOutlined className="sidebar-profile-chevron" aria-hidden />
          </div>
        )}
      </div>
    </div>
  );
}
