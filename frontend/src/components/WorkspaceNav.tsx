import {
  BookOutlined,
  FolderOpenOutlined,
  LineChartOutlined,
  MessageOutlined,
  SettingOutlined,
  SolutionOutlined,
} from "@ant-design/icons";
import type { Ref } from "react";

export type WorkspacePage = "chat" | "learning" | "bank" | "notebook" | "library";

interface WorkspaceNavProps {
  page: WorkspacePage;
  enabled: { learning: boolean; bank: boolean };
  dueCount: number;
  inert: boolean;
  navRef: Ref<HTMLElement>;
  onNavigate: (page: WorkspacePage) => void;
  onSettings: () => void;
}

const PAGES = [
  { id: "chat", label: "对话", Icon: MessageOutlined },
  { id: "learning", label: "学习", Icon: LineChartOutlined },
  { id: "bank", label: "真题", Icon: SolutionOutlined },
  { id: "notebook", label: "笔记", Icon: BookOutlined },
  { id: "library", label: "资料", Icon: FolderOpenOutlined },
] as const;

export function WorkspaceNav({
  page, enabled, dueCount, inert, navRef, onNavigate, onSettings,
}: WorkspaceNavProps) {
  return (
    <nav ref={navRef} className="workspace-nav" aria-label="学习导航" inert={inert}>
      {PAGES.map(({ id, label, Icon }) => {
        const available = id === "chat" || id === "library" || enabled[id === "bank" ? "bank" : "learning"];
        if (!available) return null;
        const count = id === "learning" ? dueCount : 0;
        return (
          <button
            key={id}
            type="button"
            className="workspace-nav-button"
            data-page={id}
            aria-current={page === id ? "page" : undefined}
            aria-label={count > 0 ? `${label}，${count} 个知识点待复习` : undefined}
            onClick={() => onNavigate(id)}
          >
            <span className="workspace-nav-icon" aria-hidden>
              <Icon />
              {count > 0 && <span className="workspace-nav-dot" />}
            </span>
            <span>{label}</span>
          </button>
        );
      })}
      <button type="button" className="workspace-nav-button workspace-nav-settings" onClick={onSettings}>
        <span className="workspace-nav-icon" aria-hidden><SettingOutlined /></span>
        <span>设置</span>
      </button>
    </nav>
  );
}
