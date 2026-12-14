import { FileSearchOutlined } from "@ant-design/icons";
import { Button } from "antd";
import { useEffect, useRef, useState } from "react";
import { localRequest } from "../lib/localStudy";
import type { ToolCall } from "../lib/messages";

interface Props {
  tool: ToolCall;
  sessionId?: string;
  onOutput?: (tool: ToolCall, output: unknown) => void;
}

export function LocalStudyCard({ tool, sessionId, onOutput }: Props) {
  const [results, setResults] = useState<string[]>();
  const [unreadable, setUnreadable] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef<AbortController | null>(null);
  const finished = useRef(false);
  useEffect(() => () => request.current?.abort(), []);
  const action = localRequest(tool);
  if (tool.state === "input-streaming") return <p className="action-status">正在整理查询…</p>;
  if (tool.state !== "input-available") {
    const shared = (tool.output as { excerpts?: unknown } | undefined)?.excerpts;
    return <p className="action-note">{action.title} · {Array.isArray(shared) ? `已分享 ${shared.length} 段摘录` : "未分享内容"}</p>;
  }
  async function preview() {
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(false);
    try {
      const result = await action.preview(sessionId ?? "", controller.signal);
      if (controller.signal.aborted) return;
      setUnreadable(result.unreadable);
      setResults(result.excerpts);
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  function finish(share: boolean) {
    if (finished.current) return;
    finished.current = true;
    request.current?.abort();
    onOutput?.(tool, share && results?.length ? { excerpts: results } : { skipped: true });
  }
  return <section className="action-card" aria-label={action.title}>
    <div className="action-head">
      <span className="action-icon" aria-hidden><FileSearchOutlined /></span>
      <div className="action-texts">
        <p className="action-title">{action.title}</p>
        <p className="action-detail">{action.detail}</p>
      </div>
    </div>
    <div className="local-study-preview" aria-live="polite">
      {error ? "读取失败，请重试或跳过。" : !results ? "先在本机预览，确认后才会将摘录发给 AI 并保存在本次对话。" :
        results.length ? results.map((part, i) => <p key={i}>{part}</p>) : "未找到可分享的摘录。"}
      {unreadable > 0 && <div>有 {unreadable} 份资料无法读取，请检查文件后重试。</div>}
    </div>
    <div className="action-buttons">
      {unreadable > 0 && <Button loading={busy} onClick={() => void preview()}>重试</Button>}
      {!results ? <Button type="primary" loading={busy} onClick={() => void preview()}>本机预览</Button> :
        results.length > 0 && <Button type="primary" disabled={busy || error} onClick={() => finish(true)}>发送以上摘录</Button>}
      <Button type="text" onClick={() => finish(false)}>跳过</Button>
    </div>
  </section>;
}
