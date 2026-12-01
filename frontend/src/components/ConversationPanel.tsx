import { DeleteOutlined, EditOutlined, PlusOutlined, ReadOutlined, SettingOutlined } from "@ant-design/icons";
import { Conversations, type ConversationItemType } from "@ant-design/x";
import { App as AntApp, Button, Empty, Input } from "antd";

import type { ConversationSummary } from "../lib/history";

interface ConversationPanelProps {
  items: ConversationSummary[];
  activeId: string;
  onNew: () => void;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onOpenSettings: () => void;
}

export function ConversationPanel({
  items,
  activeId,
  onNew,
  onSelect,
  onRename,
  onDelete,
  onOpenSettings,
}: ConversationPanelProps) {
  const { modal } = AntApp.useApp();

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
      content: `“${title}”只保存在这台设备上，删除后无法恢复。`,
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

      <Button className="new-chat" block icon={<PlusOutlined />} onClick={onNew}>
        新对话
      </Button>

      <div className="conversation-list">
        {items.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有历史会话" />
        ) : (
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
        )}
      </div>

      <div className="sidebar-footer">
        <Button type="text" block icon={<SettingOutlined />} onClick={onOpenSettings}>
          设置
        </Button>
      </div>
    </div>
  );
}
