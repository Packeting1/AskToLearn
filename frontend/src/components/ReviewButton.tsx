import { HistoryOutlined } from "@ant-design/icons";
import { App as AntApp, Button, Input, Popover } from "antd";
import { useState } from "react";

import { addConcept } from "../lib/learning";
import "../styles/review-button.css";

/** 和后端知识点名上限一致。 */
const NAME_MAX = 30;

interface ReviewButtonProps {
  /** 输入框预填的知识点名，比如这道题的考点。 */
  defaultName?: string;
  onAdded?: () => void;
}

/** 「加入复习」：手动把一个知识点放进间隔复习，今天就到期。 */
export function ReviewButton({ defaultName = "", onAdded }: ReviewButtonProps) {
  const { message } = AntApp.useApp();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(defaultName);
  const [busy, setBusy] = useState(false);
  const trimmed = name.trim();

  function toggle(next: boolean) {
    // 每次打开都回到预填的名字：上次没提交的半截输入不该留着。
    if (next) setName(defaultName);
    setOpen(next);
  }

  async function submit() {
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await addConcept(trimmed);
      void message.success("已加入复习，今天就会出现在到期里");
      setOpen(false);
      onAdded?.();
    } catch (error) {
      void message.error(error instanceof Error ? error.message : "没能加入复习");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Popover
      trigger="click"
      placement="top"
      open={open}
      onOpenChange={toggle}
      content={
        <form
          className="review-form"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Input
            value={name}
            maxLength={NAME_MAX}
            placeholder="要复习的知识点，如「洛必达法则」"
            aria-label="知识点名称"
            enterKeyHint="done"
            onChange={(event) => setName(event.target.value)}
          />
          <Button type="primary" htmlType="submit" loading={busy} disabled={!trimmed}>
            加入
          </Button>
        </form>
      }
    >
      {/* 回答气泡底部只放图标，避免和历史操作按钮挤成一排；文字靠 title 和 aria-label 保留。 */}
      <Button
        type="text"
        size="small"
        icon={<HistoryOutlined />}
        aria-label="加入复习"
        title="加入复习"
        className="review-button"
      />
    </Popover>
  );
}
