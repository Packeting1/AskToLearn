import {
  BookOutlined,
  CalendarOutlined,
  CheckOutlined,
  EditOutlined,
  FileSearchOutlined,
  LoadingOutlined,
  PlusOutlined,
  ReadOutlined,
  ReloadOutlined,
  SettingOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { Button } from "antd";
import { useRef, useState } from "react";
import type { ReactNode } from "react";

import {
  ACTION_CONFIRM_LABELS,
  ACTION_DONE_LABELS,
  type ActionName,
  type ActionOutput,
  parseAction,
  parseActionOutput,
} from "../lib/actions";
import type { ToolCall } from "../lib/messages";

const ICONS: Record<ActionName, ReactNode> = {
  open_learning: <ReadOutlined />,
  open_plan: <CalendarOutlined />,
  open_bank: <FileSearchOutlined />,
  open_notebook: <BookOutlined />,
  open_profile: <UserOutlined />,
  open_settings: <SettingOutlined />,
  start_review: <ReloadOutlined />,
  start_quiz: <EditOutlined />,
  new_conversation: <PlusOutlined />,
  add_review_concept: <ReloadOutlined />,
  bookmark_answer: <BookOutlined />,
};

interface ActionSuggestionCardProps {
  tool: ToolCall;
  /** 学生的决定。返回是否真的过去了（这个功能在当前后端不可用时为 false）。 */
  onDecide: (output: ActionOutput) => boolean;
}

/**
 * AI 的建议卡：一句话说要做什么，学生点「好」界面才过去，点「不用了」就收起。
 * 做过的决定（回填到工具输出里）在重开历史会话后仍然显示成一行淡色记录，不会重复执行。
 */
export function ActionSuggestionCard({ tool, onDecide }: ActionSuggestionCardProps) {
  const [decided, setDecided] = useState<ActionOutput>();
  const [applied, setApplied] = useState(true);
  /** 已经做过决定：组件还没来得及重渲染时挡住第二次点击。 */
  const settled = useRef(false);
  const suggestion = parseAction(tool.input);
  const decision = decided ?? parseActionOutput(tool.output);

  if (tool.state === "input-streaming") {
    return (
      <p className="action-card action-status">
        <LoadingOutlined /> 正在整理建议…
      </p>
    );
  }

  if (!suggestion) {
    return (
      <section className="action-card" aria-label="AI 的建议">
        <p className="action-status">这条建议无效</p>
      </section>
    );
  }

  if (decision) {
    const done = decision.accepted;
    return (
      <p className="action-note">
        {done && <CheckOutlined aria-hidden />}
        {done
          ? applied
            ? ACTION_DONE_LABELS[suggestion.action]
            : "这个功能现在不可用"
          : "已忽略这条建议"}
      </p>
    );
  }

  function decide(accepted: boolean) {
    // 只认第一次：点快了、或者回车和点击一起来，不能执行两遍。
    if (settled.current) return;
    settled.current = true;
    const output = { accepted };
    setDecided(output);
    setApplied(onDecide(output) !== false);
  }

  return (
    <section className="action-card" aria-label="AI 的建议">
      <div className="action-head">
        <span className="action-icon" aria-hidden>
          {ICONS[suggestion.action]}
        </span>
        <div className="action-texts">
          <p className="action-title">{suggestion.title}</p>
          <p className="action-detail">{suggestion.detail}</p>
        </div>
      </div>
      <div className="action-buttons">
        <Button type="primary" onClick={() => decide(true)}>
          {ACTION_CONFIRM_LABELS[suggestion.action] ?? "好，带我去"}
        </Button>
        <Button type="text" onClick={() => decide(false)}>
          不用了
        </Button>
      </div>
    </section>
  );
}
