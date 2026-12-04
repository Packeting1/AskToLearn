import {
  CheckOutlined,
  CopyOutlined,
  LoadingOutlined,
  PauseCircleOutlined,
  ReloadOutlined,
  SoundOutlined,
  StarFilled,
  StarOutlined,
} from "@ant-design/icons";
import { Button, Tooltip, message } from "antd";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { copyText } from "../lib/clipboard";
import type { SpeakerState } from "../hooks/useSpeaker";

import "../styles/chat-extras.css";

const COPIED_MS = 1600;

interface AnswerActionsProps {
  /** 回答的 Markdown 原文，复制和收藏用它。 */
  text: string;
  /** 生成中的回答只留朗读；不传时保持原来的整排操作。 */
  showCopy?: boolean;
  /** 朗读；后端没有 TTS 时不传。 */
  speech?: { phase?: SpeakerState["phase"]; onSpeak: () => void; onStop: () => void };
  /** 重新生成这一条；只有最后一条回答、且没在生成时才传。 */
  onRegenerate?: () => void;
  /** 收藏整条回答；后端没有笔记本时不传。返回 false 表示没收藏成。 */
  onBookmark?: () => Promise<boolean | void> | void;
  /** 留给「加入复习」等后加的按钮。 */
  extra?: ReactNode;
}

/** 回答下面的一排操作；图标变化就是反馈，触屏上看不到 Tooltip。 */
export function AnswerActions({
  text,
  showCopy = true,
  speech,
  onRegenerate,
  onBookmark,
  extra,
}: AnswerActionsProps) {
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  // 收藏是网络请求：用 ref 同步挡住同一帧里的第二次点击，防止重复写进笔记本。
  const savingRef = useRef(false);
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    if (!(await copyText(text))) {
      void message.error("复制失败，请手动选中文字复制");
      return;
    }
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
  }

  async function bookmark() {
    // 收藏成功后仍允许再点：学生可能想再存一份，或者上次存错了想重来。
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      if ((await onBookmark?.()) !== false) setSaved(true);
    } catch {
      // 调用方通常已经提示过；这里兜住没处理的异常，按钮保持可再试。
      void message.error("收藏失败");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  const phase = speech?.phase;
  return (
    <div className="answer-actions" role="group" aria-label="回答操作">
      {showCopy && (
        <Tooltip title={copied ? "已复制" : "复制回答"}>
          <Button
            type="text"
            size="small"
            aria-label={copied ? "已复制" : "复制回答"}
            icon={copied ? <CheckOutlined /> : <CopyOutlined />}
            onClick={() => void copy()}
          />
        </Tooltip>
      )}
      {onRegenerate && (
        <Tooltip title="重新生成">
          <Button
            type="text"
            size="small"
            aria-label="重新生成"
            icon={<ReloadOutlined />}
            onClick={onRegenerate}
          />
        </Tooltip>
      )}
      {speech && (
        <Tooltip title={phase ? "停止朗读" : "朗读这段回答"}>
          <Button
            type="text"
            size="small"
            aria-label={phase ? "停止朗读" : "朗读"}
            icon={
              phase === "loading" ? (
                <LoadingOutlined />
              ) : phase ? (
                <PauseCircleOutlined />
              ) : (
                <SoundOutlined />
              )
            }
            onClick={phase ? speech.onStop : speech.onSpeak}
          />
        </Tooltip>
      )}
      {onBookmark && (
        <Tooltip title={saved ? "已收藏" : "收藏到笔记本"}>
          <Button
            type="text"
            size="small"
            className={saved ? "is-on" : undefined}
            aria-label={saving ? "正在收藏" : saved ? "已收藏" : "收藏回答"}
            aria-pressed={saved}
            aria-busy={saving}
            loading={saving}
            icon={saved ? <StarFilled /> : <StarOutlined />}
            onClick={() => void bookmark()}
          />
        </Tooltip>
      )}
      {extra}
      {phase === "loading" && <span className="answer-hint">合成中…</span>}
    </div>
  );
}
