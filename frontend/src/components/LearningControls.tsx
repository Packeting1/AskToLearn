import { DeleteOutlined } from "@ant-design/icons";
import { Button, Input, Popconfirm } from "antd";
import { useRef, useState } from "react";

interface InlineEditProps {
  value: string;
  placeholder: string;
  maxLength: number;
  /** 读屏和测试用的名字，如"目标院校与专业"。 */
  label: string;
  /** 内容有变化才会调用；空字符串表示清除。 */
  onSave: (value: string) => void;
}

/** 点一下变成输入框：回车或失焦保存，Esc 放弃。 */
export function InlineEdit({ value, placeholder, maxLength, label, onSave }: InlineEditProps) {
  const [editing, setEditing] = useState(false);
  const cancelled = useRef(false);

  if (!editing) {
    return (
      <Button
        type="text"
        className="inline-edit"
        aria-label={`编辑${label}`}
        onClick={() => {
          cancelled.current = false;
          setEditing(true);
        }}
      >
        {value || <span className="inline-edit-empty">{placeholder}</span>}
      </Button>
    );
  }
  return (
    <Input
      autoFocus
      aria-label={label}
      defaultValue={value}
      maxLength={maxLength}
      enterKeyHint="done"
      onPressEnter={(event) => event.currentTarget.blur()}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        // 不然 Esc 会连抽屉一起关掉。
        event.stopPropagation();
        cancelled.current = true;
        event.currentTarget.blur();
      }}
      onBlur={(event) => {
        setEditing(false);
        const next = event.currentTarget.value.trim();
        if (!cancelled.current && next !== value.trim()) onSave(next);
      }}
    />
  );
}

export function DeleteButton({
  label,
  title,
  onConfirm,
}: {
  label: string;
  title: string;
  onConfirm: () => void;
}) {
  return (
    <Popconfirm
      title={title}
      okText="删除"
      okButtonProps={{ danger: true }}
      cancelText="取消"
      onConfirm={onConfirm}
    >
      <Button type="text" danger icon={<DeleteOutlined />} aria-label={label} />
    </Popconfirm>
  );
}
