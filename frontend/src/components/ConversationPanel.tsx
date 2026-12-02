import {
  BookOutlined,
  DeleteOutlined,
  EditOutlined,
  LineChartOutlined,
  PlusOutlined,
  ReadOutlined,
  SettingOutlined,
  SolutionOutlined,
} from "@ant-design/icons";
import { Conversations, type ConversationItemType } from "@ant-design/x";
import { App as AntApp, Badge, Button, Empty, Input, Spin } from "antd";
import { useEffect, useRef } from "react";

import type { ConversationSummary } from "../lib/history";

interface ConversationPanelProps {
  items: ConversationSummary[];
  activeId: string;
  hasMore: boolean;
  loadingMore: boolean;
  onNew: () => void;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onOpenSettings: () => void;
  onLoadMore: () => void;
  /** 后端开了记忆才显示"我的学习"；`dueCount` 是到期待复习的知识点数，显示成徽标。 */
  learning?: { dueCount: number; onOpen: () => void };
  /** 同一个开关下的"笔记本"（收藏的摘录）。 */
  onOpenNotebook?: () => void;
  /** 导入了题库才有"真题"。 */
  onOpenBank?: () => void;
  /** 侧栏最上面的个人资料行。 */
  profile?: { initial: string; title: string; subtitle: string; onOpen: () => void };
}

export function ConversationPanel({
  items,
  activeId,
  hasMore,
  loadingMore,
  onNew,
  onSelect,
  onRename,
  onDelete,
  onOpenSettings,
  onLoadMore,
  learning,
  onOpenNotebook,
  onOpenBank,
  profile,
}: ConversationPanelProps) {
  const { modal } = AntApp.useApp();
  const listRef = useRef<HTMLDivElement>(null);

  // 一页没撑满侧栏时没有滚动条，用户没法上拉，先补到能滚为止。
  // 不依赖 loadingMore：读失败后它会变回 false，依赖它就会没完没了地重试（onLoadMore 自己防重入）。
  useEffect(() => {
    const element = listRef.current;
    if (!element || !hasMore) return;
    if (element.scrollHeight <= element.clientHeight + 8) onLoadMore();
  }, [items.length, hasMore, onLoadMore]);

  function askRename(item: ConversationItemType) {
    const current = items.find((entry) => entry.id === item.key)?.title ?? "";
    let next = current;
    modal.confirm({
      title: "重命名会话",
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
      content: `“${title}”只保存在这台设备上，会话和里面的消息会一起删掉，无法恢复。`,
      okText: "删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: () => onDelete(String(item.key)),
    });
  }

  return (
    <div className="sidebar-inner">
      <div className="brand">
        <ReadOutlined className="brand-icon" />
        <span>AskToLearn</span>
      </div>

      <Button block className="sidebar-new" icon={<PlusOutlined />} onClick={onNew}>
        新对话
      </Button>

      <div
        className="conversation-list"
        ref={listRef}
        onScroll={(event) => {
          const element = event.currentTarget;
          // 滚到底部再取下一页；离底 80px 时提前加载，滚动不会顿一下。
          if (
            hasMore &&
            !loadingMore &&
            element.scrollHeight - element.scrollTop - element.clientHeight < 80
          ) {
            onLoadMore();
          }
        }}
      >
        {items.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有历史会话" />
        ) : (
          <>
            <p className="sidebar-section-title">最近</p>
            <Conversations
              activeKey={activeId}
              items={items.map((item) => ({ key: item.id, label: item.title }))}
              onActiveChange={(key) => onSelect(String(key))}
              menu={(item) => ({
                items: [
                  { key: "rename", label: "重命名", icon: <EditOutlined /> },
                  { key: "delete", label: "删除", icon: <DeleteOutlined />, danger: true },
                ],
                onClick: ({ key, domEvent }) => {
                  domEvent.stopPropagation();
                  if (key === "rename") askRename(item);
                  else if (key === "delete") askDelete(item);
                },
              })}
            />
            {(hasMore || loadingMore) && (
              <div className="load-more">
                {loadingMore ? (
                  <Spin size="small" />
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

      <div className="sidebar-footer">
        {profile && (
          <button type="button" className="sidebar-profile" onClick={profile.onOpen}>
            <span className="profile-avatar">{profile.initial}</span>
            <span className="sidebar-profile-text">
              <span className="sidebar-profile-title">{profile.title}</span>
              <span className="sidebar-profile-sub">{profile.subtitle}</span>
            </span>
          </button>
        )}
        {learning && (
          <Button type="text" block icon={<LineChartOutlined />} onClick={learning.onOpen}>
            我的学习
            <Badge count={learning.dueCount} overflowCount={99} size="small" className="learning-badge" />
          </Button>
        )}
        {onOpenNotebook && (
          <Button type="text" block icon={<BookOutlined />} onClick={onOpenNotebook}>
            笔记本
          </Button>
        )}
        {onOpenBank && (
          <Button type="text" block icon={<SolutionOutlined />} onClick={onOpenBank}>
            真题
          </Button>
        )}
        <Button type="text" block icon={<SettingOutlined />} onClick={onOpenSettings}>
          设置
        </Button>
      </div>
    </div>
  );
}
