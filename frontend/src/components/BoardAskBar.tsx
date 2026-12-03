import { CloseOutlined, SendOutlined } from "@ant-design/icons";
import { Button, Input, Tooltip } from "antd";
import { useState } from "react";

interface BoardAskBarProps {
  /** 不能问的原因；有值就禁用并显示原因。 */
  disabledReason?: string;
  sending: boolean;
  onSend: (text: string) => void;
  onClose: () => void;
}

/** 全屏里看不到输入框，所以画板上自带一条贴底的提问栏；留空就相当于"看看我写得对不对"。 */
export function BoardAskBar({ disabledReason, sending, onSend, onClose }: BoardAskBarProps) {
  const [text, setText] = useState("");
  const disabled = disabledReason !== undefined || sending;

  function send() {
    if (disabled) return;
    onSend(text);
    setText("");
  }

  return (
    <section className="board-ask" aria-label="问 AI">
      <Input.TextArea
        autoFocus
        aria-label="问 AI 的内容"
        enterKeyHint="send"
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder="问点什么，比如：看看我写的对不对"
        autoSize={{ minRows: 1, maxRows: 4 }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          send();
        }}
      />
      <Tooltip title="发送（留空就让它看看写得对不对）">
        <Button
          type="primary"
          aria-label="发送给 AI"
          icon={<SendOutlined />}
          loading={sending}
          disabled={disabled}
          onClick={send}
        />
      </Tooltip>
      <Tooltip title="收起">
        <Button type="text" aria-label="收起问 AI" icon={<CloseOutlined />} onClick={onClose} />
      </Tooltip>
      <p className="board-ask-hint">{disabledReason ?? "画板会随这条提问一起发出去，发完回到侧边看回答。"}</p>
    </section>
  );
}
