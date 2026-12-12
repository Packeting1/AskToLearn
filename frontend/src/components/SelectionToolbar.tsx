import {
  BranchesOutlined,
  CopyOutlined,
  MessageOutlined,
  PauseCircleOutlined,
  QuestionCircleOutlined,
  SoundOutlined,
  StarOutlined,
} from "@ant-design/icons";
import { App as AntApp, Button } from "antd";

import type { PendingSelection } from "../hooks/useSelectionQuote";
import { copyText } from "../lib/clipboard";

interface SelectionToolbarProps {
  pending: PendingSelection;
  /** 点完任何一个操作都先收起操作条和选区，再执行操作。 */
  dismiss: () => void;
  /** 正在朗读选中的文字：按钮变成"停止"。 */
  reading?: boolean;
  onRead?: (text: string) => void;
  /** 「没懂」：把选中的这段直接发给模型，请它换个说法讲。 */
  onAsk?: (text: string) => void;
  onQuote?: (text: string) => void;
  onBranch?: (text: string) => void;
  onBookmark?: (text: string) => void;
  onPractice?: (text: string) => void;
  branchLabel?: string;
}

/** 选中文字后浮出的操作条；复制总是有，其余按调用方传的回调显示。 */
export function SelectionToolbar({
  pending,
  dismiss,
  reading = false,
  onRead,
  onAsk,
  onQuote,
  onBranch,
  onBookmark,
  onPractice,
  branchLabel = "子引用",
}: SelectionToolbarProps) {
  const { message } = AntApp.useApp();

  function act(action: (text: string) => void) {
    return () => {
      dismiss();
      action(pending.quote);
    };
  }

  const copy = act((text) => {
    void copyText(text).then((ok) =>
      ok ? message.success("已复制") : message.warning("复制失败，手动选一下吧"),
    );
  });

  return (
    <div
      className={pending.docked ? "selection-toolbar docked" : "selection-toolbar"}
      style={pending.docked ? undefined : { top: pending.top, left: pending.left }}
      role="toolbar"
      aria-label="选中的文字"
      // 点工具条不能把选区弄丢，所以按下时就拦下来。
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
    >
      <Button type="text" size="small" icon={<CopyOutlined />} onClick={copy}>
        复制
      </Button>
      {onAsk && (
        <Button
          type="text"
          size="small"
          icon={<QuestionCircleOutlined />}
          aria-label="没懂，换个说法讲"
          onClick={act(onAsk)}
        >
          没懂
        </Button>
      )}
      {onRead && (
        <Button
          type="text"
          size="small"
          icon={reading ? <PauseCircleOutlined /> : <SoundOutlined />}
          aria-pressed={reading}
          onClick={act(onRead)}
        >
          {reading ? "停止" : "朗读"}
        </Button>
      )}
      {onQuote && (
        <Button type="text" size="small" icon={<MessageOutlined />} onClick={act(onQuote)}>
          引用
        </Button>
      )}
      {onBookmark && (
        <Button type="text" size="small" icon={<StarOutlined />} onClick={act(onBookmark)}>
          收藏
        </Button>
      )}
      {onPractice && <Button type="text" size="small" onClick={act(onPractice)}>考我这个</Button>}
      {onBranch && (
        <Button type="text" size="small" icon={<BranchesOutlined />} onClick={act(onBranch)}>
          {branchLabel}
        </Button>
      )}
    </div>
  );
}
