import { CloseOutlined, ExpandOutlined } from "@ant-design/icons";
import { Button } from "antd";
import type { UIMessage } from "ai";
import { useRef } from "react";
import { createPortal } from "react-dom";

import type { Capabilities } from "../lib/api";
import type { ClientContext } from "../lib/chat";
import type { DetailLevel, SendShortcut, ThinkingLevel } from "../lib/prefs";
import { ChatView } from "./ChatView";

interface QuickChatProps {
  /** 一次性的会话 id：不进本机历史，关闭即毁。 */
  sessionId: string;
  /** 打开后自动发出的提问。 */
  prompt: string;
  capabilities: Capabilities;
  autoRead: boolean;
  speechRate: number;
  sendShortcut: SendShortcut;
  showThinking: boolean;
  thinking: ThinkingLevel;
  onThinking: (level: ThinkingLevel) => void;
  detail: DetailLevel;
  onDetail: (level: DetailLevel) => void;
  getClientContext?: () => ClientContext | undefined;
  onClose: () => void;
  /** 右上角「全屏」：带着已经聊出来的消息去主对话；还在生成时为空。 */
  onFullscreen: (messages: UIMessage[]) => void;
}

/**
 * 快捷提问：停在右下角的小对话，关掉就不留（不写会话列表、不参与子引用）。
 * 用来从试卷、真题里问一句再回到原处，不用离开当前界面。
 */
export function QuickChat({
  sessionId,
  prompt,
  capabilities,
  autoRead,
  speechRate,
  sendShortcut,
  showThinking,
  thinking,
  onThinking,
  detail,
  onDetail,
  getClientContext,
  onClose,
  onFullscreen,
}: QuickChatProps) {
  /** ChatView 只在生成结束时把消息交回来；全屏时用它把这次对话带走。 */
  const latest = useRef<UIMessage[]>([]);
  // 挂到 body 上：抽屉、面板都是 portal，浮窗要跟它们在同一层里比 z-index。
  return createPortal(
    <section className="quick-chat" role="dialog" aria-label="快捷提问">
      <header className="quick-chat-head">
        <span className="quick-chat-title">快捷提问</span>
        <span className="quick-chat-hint">关闭不保留</span>
        <Button
          type="text"
          icon={<ExpandOutlined />}
          aria-label="在主对话里继续"
          onClick={() => onFullscreen(latest.current)}
        />
        <Button type="text" icon={<CloseOutlined />} aria-label="关闭快捷提问" onClick={onClose} />
      </header>
      <div className="quick-chat-body">
        <ChatView
          sessionId={sessionId}
          initialMessages={[]}
          capabilities={capabilities}
          autoRead={autoRead}
          speechRate={speechRate}
          sendShortcut={sendShortcut}
          showThinking={showThinking}
          thinking={thinking}
          onThinking={onThinking}
          detail={detail}
          onDetail={onDetail}
          showWelcome={false}
          autoSend={prompt}
          getClientContext={getClientContext}
          onPersist={(_, messages) => {
            latest.current = messages;
          }}
        />
      </div>
    </section>,
    document.body,
  );
}
