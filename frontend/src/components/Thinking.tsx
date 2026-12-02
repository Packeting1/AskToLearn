import { Think } from "@ant-design/x";
import { useState } from "react";

import { thinkingTitle } from "../lib/duration";
import { useElapsedSeconds } from "../hooks/useElapsedSeconds";
import { Markdown } from "./Markdown";

interface ThinkingProps {
  text: string;
  /** 模型正在思考（这段思考还在流式输出）。 */
  active: boolean;
}

/**
 * 模型的思考过程。思考时展开，方便看到它在想什么；思考结束自动收起，别占满屏幕；
 * 用户手动点开或收起后，保持他的选择直到下一次状态变化。标题带用时：思考中 7 秒 → 思考了 12 秒。
 */
export function Thinking({ text, active }: ThinkingProps) {
  const [expanded, setExpanded] = useState(active);
  const [wasActive, setWasActive] = useState(active);
  // 只计这一次亲眼看到的思考；打开历史会话时没有计时，标题就只写「思考过程」。
  const seconds = useElapsedSeconds(active);
  // 思考开始或结束时重置展开状态；写在渲染期间而不是 effect 里，避免多渲染一帧。
  if (active !== wasActive) {
    setWasActive(active);
    setExpanded(active);
  }

  return (
    <Think
      className="thinking-block"
      title={thinkingTitle(active, seconds)}
      loading={active}
      blink={active}
      expanded={expanded}
      onExpand={setExpanded}
    >
      <div className="thinking-text">
        <Markdown final={!active}>{text}</Markdown>
      </div>
    </Think>
  );
}
