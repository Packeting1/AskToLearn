import {
  CloseOutlined,
  DownOutlined,
  ExpandOutlined,
  MessageOutlined,
  MinusOutlined,
  UpOutlined,
} from "@ant-design/icons";
import { Button } from "antd";
import type { UIMessage } from "ai";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { Capabilities } from "../lib/api";
import type { ClientContext } from "../lib/chat";
import type { DetailLevel, SendShortcut, ThinkingLevel } from "../lib/prefs";
import { type Box, type Point, askContext, clampOffset } from "../lib/quickChat";
import "../styles/quick-chat.css";
import { ChatView } from "./ChatView";
import { Markdown } from "./Markdown";

/** 和样式里的退场时长（--dur-base）一致；改一边要改另一边。 */
const LEAVE_MS = 240;
/** 折叠时露两行，超过这么多字才值得给「展开」。 */
const FOLD_CHARS = 60;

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

/** 软键盘弹出会改变可见区，拖动范围每次都按当前的可视区算。 */
function visibleBox(): Box {
  const view = window.visualViewport;
  const left = view?.offsetLeft ?? 0;
  const top = view?.offsetTop ?? 0;
  return {
    left,
    top,
    right: left + (view?.width ?? window.innerWidth),
    bottom: top + (view?.height ?? window.innerHeight),
  };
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
  /** 标题栏拖出来的偏移，只在这一段时间里记着。 */
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });
  const [minimized, setMinimized] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const section = useRef<HTMLElement>(null);
  const drag = useRef<{ start: Point; offset: Point; base: Box }>(undefined);
  const timer = useRef<number>(undefined);
  const context = askContext(prompt);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  // 软键盘弹起 / 收起时可见区变了，旧偏移可能把浮窗推出屏幕，拉回来。
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const reclamp = () => {
      const element = section.current;
      // 最小化时 display:none，量出来的是 0，不能拿它去夹偏移。
      if (!element || !element.offsetParent) return;
      const box = element.getBoundingClientRect();
      setOffset((current) =>
        clampOffset(
          {
            left: box.left - current.x,
            top: box.top - current.y,
            right: box.right - current.x,
            bottom: box.bottom - current.y,
          },
          current,
          visibleBox(),
        ),
      );
    };
    view.addEventListener("resize", reclamp);
    return () => view.removeEventListener("resize", reclamp);
  }, []);

  function startDrag(event: React.PointerEvent<HTMLDivElement>) {
    // 标题栏上的按钮要能点，不能顺手把窗拖走。
    if ((event.target as HTMLElement).closest("button")) return;
    const box = section.current?.getBoundingClientRect();
    if (!box) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      start: { x: event.clientX, y: event.clientY },
      offset,
      base: {
        left: box.left - offset.x,
        top: box.top - offset.y,
        right: box.right - offset.x,
        bottom: box.bottom - offset.y,
      },
    };
  }

  function moveDrag(event: React.PointerEvent<HTMLDivElement>) {
    const state = drag.current;
    if (!state) return;
    setOffset(
      clampOffset(
        state.base,
        {
          x: state.offset.x + event.clientX - state.start.x,
          y: state.offset.y + event.clientY - state.start.y,
        },
        visibleBox(),
      ),
    );
  }

  function close() {
    if (leaving) return;
    setLeaving(true);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    timer.current = window.setTimeout(onClose, reduced ? 0 : LEAVE_MS);
  }

  // 挂到 body 上：抽屉、面板都是 portal，浮窗要跟它们在同一层里比 z-index。
  return createPortal(
    <>
      <div
        className={`quick-chat-layer${minimized ? " is-minimized" : ""}`}
        style={{ transform: `translate(${offset.x}px, ${offset.y}px)` }}
      >
        <section
          ref={section}
          className={`quick-chat${leaving ? " is-leaving" : ""}`}
          role="dialog"
          aria-label="快捷提问"
        >
          {/* 只有标题栏能拖：正文里手指要滚消息，整窗拖拽会和滚动抢手势。 */}
          <div
            className="quick-chat-head"
            onPointerDown={startDrag}
            onPointerMove={moveDrag}
            onPointerUp={() => {
              drag.current = undefined;
            }}
            onPointerCancel={() => {
              drag.current = undefined;
            }}
          >
            <span className="quick-chat-title">快捷提问</span>
            <span className="quick-chat-hint">关闭不保留</span>
            <Button
              type="text"
              icon={<MinusOutlined />}
              aria-label="最小化快捷提问"
              onClick={() => setMinimized(true)}
            />
            <Button
              type="text"
              icon={<ExpandOutlined />}
              aria-label="在主对话里继续"
              onClick={() => onFullscreen(latest.current)}
            />
            <Button type="text" icon={<CloseOutlined />} aria-label="关闭快捷提问" onClick={close} />
          </div>
          {context && (
            <div className={`quick-chat-context${expanded ? " is-open" : ""}`}>
              <div className="quick-chat-context-body">
                <Markdown final>{context}</Markdown>
              </div>
              {(expanded || context.length > FOLD_CHARS || context.split("\n").length > 2) && (
                <button
                  type="button"
                  className="quick-chat-fold"
                  aria-expanded={expanded}
                  onClick={() => setExpanded((open) => !open)}
                >
                  {expanded ? "收起题目" : "展开题目"}
                  {expanded ? <UpOutlined aria-hidden /> : <DownOutlined aria-hidden />}
                </button>
              )}
            </div>
          )}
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
        </section>
      </div>
      {minimized && (
        <button
          type="button"
          className="quick-chat-pill"
          onClick={() => setMinimized(false)}
          aria-label="恢复快捷提问"
        >
          <MessageOutlined aria-hidden />
          快捷提问
        </button>
      )}
    </>,
    document.body,
  );
}
