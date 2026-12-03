import { ApartmentOutlined, AppstoreAddOutlined, SoundOutlined } from "@ant-design/icons";
import { Button, Dropdown } from "antd";
import { createPortal } from "react-dom";

export type OrganizeAction = "mindmap" | "overview";

interface OrganizeMenuProps {
  /** 顶栏里放按钮的位置；还没挂好时不渲染。 */
  slot: HTMLElement | null;
  disabled: boolean;
  /** 语音概览要后端有朗读。 */
  tts: boolean;
  onPick: (action: OrganizeAction) => void;
}

/** 顶栏的「整理」：把已有对话收束成导图或一段可以听的复习稿。 */
export function OrganizeMenu({ slot, disabled, tts, onPick }: OrganizeMenuProps) {
  if (!slot) return null;
  return createPortal(
    <Dropdown
      disabled={disabled}
      trigger={["click"]}
      menu={{
        items: [
          { key: "mindmap", icon: <ApartmentOutlined />, label: "画成思维导图" },
          ...(tts ? [{ key: "overview", icon: <SoundOutlined />, label: "语音概览" }] : []),
        ],
        onClick: ({ key }) => onPick(key as OrganizeAction),
      }}
    >
      <Button
        type="text"
        icon={<AppstoreAddOutlined />}
        aria-label="整理"
        aria-haspopup="menu"
        disabled={disabled}
      >
        整理
      </Button>
    </Dropdown>,
    slot,
  );
}
