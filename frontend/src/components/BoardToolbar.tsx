import {
  ClearOutlined,
  CloseOutlined,
  EyeOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  MessageOutlined,
  ReadOutlined,
  RedoOutlined,
  SettingOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import { Button, Flex, Popover, Segmented, Switch, Tooltip } from "antd";

import type { BoardTool } from "../lib/board";

const TOOLS: { value: BoardTool; label: string }[] = [
  { value: "pen", label: "写字" },
  { value: "eraser", label: "橡皮" },
  { value: "select", label: "框选" },
];

interface ToolProps {
  tool: BoardTool;
  onTool: (tool: BoardTool) => void;
}

interface HistoryProps {
  canUndo: boolean;
  canRedo: boolean;
  hasStrokes: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
}

export interface BoardOptionsProps {
  attachBoard: boolean;
  onAttachBoard: (value: boolean) => void;
  canWatch: boolean;
  watchBoard: boolean;
  onWatchBoard: (value: boolean) => void;
  /** 「现在看看」正在请求。 */
  looking: boolean;
  /** 画板有内容、主会话没在回答时才让看。 */
  canLook: boolean;
  onLookNow: () => void;
}

function ToolPicker({ tool, onTool }: ToolProps) {
  return (
    <Segmented
      size="small"
      value={tool}
      options={TOOLS}
      onChange={(value) => onTool(value as BoardTool)}
    />
  );
}

function HistoryButtons({ canUndo, canRedo, hasStrokes, onUndo, onRedo, onClear }: HistoryProps) {
  return (
    <Flex gap={2} className="board-history">
      <Tooltip title="撤销">
        <Button
          type="text"
          size="small"
          aria-label="撤销"
          icon={<UndoOutlined />}
          disabled={!canUndo}
          onClick={onUndo}
        />
      </Tooltip>
      <Tooltip title="重做">
        <Button
          type="text"
          size="small"
          aria-label="重做"
          icon={<RedoOutlined />}
          disabled={!canRedo}
          onClick={onRedo}
        />
      </Tooltip>
      <Tooltip title="清空画板（可撤销）">
        <Button
          type="text"
          size="small"
          aria-label="清空画板"
          icon={<ClearOutlined />}
          disabled={!hasStrokes}
          onClick={onClear}
        />
      </Tooltip>
    </Flex>
  );
}

function Options({
  attachBoard,
  onAttachBoard,
  canWatch,
  watchBoard,
  onWatchBoard,
  looking,
  canLook,
  onLookNow,
}: BoardOptionsProps) {
  return (
    <Flex vertical gap={8} className="board-options-list">
      <Tooltip title="画板有新内容时，发送消息会自动附上这块画板">
        <label>
          <Switch size="small" checked={attachBoard} onChange={onAttachBoard} />
          随消息自动附带
        </label>
      </Tooltip>
      {canWatch && (
        <Tooltip title="空闲时 AI 会悄悄看一眼，发现明显错误才提示；会把画板图片发给模型">
          <label>
            <Switch size="small" checked={watchBoard} onChange={onWatchBoard} />
            画板旁观
          </label>
        </Tooltip>
      )}
      {canWatch && (
        <Tooltip title="现在就让 AI 看一眼画板（会发一张画板图）">
          <Button
            size="small"
            icon={<EyeOutlined />}
            loading={looking}
            disabled={!canLook}
            onClick={onLookNow}
          >
            现在看看
          </Button>
        </Tooltip>
      )}
    </Flex>
  );
}

export function BoardOptions(props: BoardOptionsProps) {
  return (
    <div className="board-options">
      <Options {...props} />
    </div>
  );
}

interface SideHeaderProps extends ToolProps, HistoryProps {
  canToggle: boolean;
  onToggleMode: () => void;
  onClose: () => void;
}

export function BoardSideHeader({
  tool,
  onTool,
  canUndo,
  canRedo,
  hasStrokes,
  onUndo,
  onRedo,
  onClear,
  canToggle,
  onToggleMode,
  onClose,
}: SideHeaderProps) {
  return (
    <header className="board-head">
      <ToolPicker tool={tool} onTool={onTool} />
      <Flex gap={2}>
        <HistoryButtons
          canUndo={canUndo}
          canRedo={canRedo}
          hasStrokes={hasStrokes}
          onUndo={onUndo}
          onRedo={onRedo}
          onClear={onClear}
        />
        {canToggle && (
          <Tooltip title="全屏写">
            <Button
              type="text"
              size="small"
              aria-label="全屏"
              icon={<FullscreenOutlined />}
              onClick={onToggleMode}
            />
          </Tooltip>
        )}
        <Tooltip title="收起画板">
          <Button
            type="text"
            size="small"
            aria-label="收起画板"
            icon={<CloseOutlined />}
            onClick={onClose}
          />
        </Tooltip>
      </Flex>
    </header>
  );
}

interface FullHeaderProps extends ToolProps, HistoryProps, BoardOptionsProps {
  canToggle: boolean;
  onToggleMode: () => void;
  onClose: () => void;
  askOpen: boolean;
  onAsk: () => void;
  referenceOpen: boolean;
  onReference: () => void;
}

export function BoardFullHeader({
  tool,
  onTool,
  canUndo,
  canRedo,
  hasStrokes,
  onUndo,
  onRedo,
  onClear,
  canToggle,
  onToggleMode,
  onClose,
  askOpen,
  onAsk,
  referenceOpen,
  onReference,
  canWatch,
  looking,
  canLook,
  onLookNow,
  ...options
}: FullHeaderProps) {
  return (
    <header className="board-head board-full-bar">
      <ToolPicker tool={tool} onTool={onTool} />
      <HistoryButtons
        canUndo={canUndo}
        canRedo={canRedo}
        hasStrokes={hasStrokes}
        onUndo={onUndo}
        onRedo={onRedo}
        onClear={onClear}
      />
      <Flex gap={2} className="board-actions">
        {canWatch && (
          <Tooltip title={canLook ? "现在看看画板" : "画板为空或主会话正在回答"}>
            <Button
              type="text"
              aria-label="现在看看"
              icon={<EyeOutlined />}
              loading={looking}
              disabled={!canLook}
              onClick={onLookNow}
            />
          </Tooltip>
        )}
        <Tooltip title="看看上面的题目">
          <Button
            type={referenceOpen ? "default" : "text"}
            aria-label="题目"
            icon={<ReadOutlined />}
            onClick={onReference}
          >
            题目
          </Button>
        </Tooltip>
        <Tooltip title="问 AI 这道题写得对不对">
          <Button
            type={askOpen ? "primary" : "text"}
            aria-label="问 AI"
            icon={<MessageOutlined />}
            onClick={onAsk}
          >
            问 AI
          </Button>
        </Tooltip>
        <Popover
          trigger="click"
          placement="bottomRight"
          content={
            <Options
              {...options}
              canWatch={canWatch}
              looking={looking}
              canLook={canLook}
              onLookNow={onLookNow}
            />
          }
          title="画板选项"
        >
          <Button type="text" aria-label="选项" icon={<SettingOutlined />}>
            选项
          </Button>
        </Popover>
        {canToggle && (
          <Tooltip title="回到侧边">
            <Button
              type="text"
              aria-label="回到侧边"
              icon={<FullscreenExitOutlined />}
              onClick={onToggleMode}
            />
          </Tooltip>
        )}
        <Tooltip title="关闭画板">
          <Button type="text" aria-label="关闭画板" icon={<CloseOutlined />} onClick={onClose} />
        </Tooltip>
      </Flex>
    </header>
  );
}
