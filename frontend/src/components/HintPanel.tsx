import { BulbOutlined } from "@ant-design/icons";
import { Button } from "antd";
import { useEffect, useRef, useState } from "react";

import "../styles/hint.css";

export type HintLevel = 1 | 2 | 3;

interface HintPanelProps {
  request: (level: HintLevel) => Promise<string | null>;
  label?: string;
  disabled?: boolean;
  className?: string;
  /** 卡住时在入口旁加一句提醒；只显示，不自动展开，也不请求。 */
  stuck?: boolean;
}

const NEXT_LEVEL: Record<HintLevel, HintLevel | undefined> = { 1: 2, 2: 3, 3: undefined };

/** 做题时的阶梯提示：学生点一次给一级，收起后下次重新从第一级开始。 */
export function HintPanel({
  request,
  label = "提示",
  disabled = false,
  className,
  stuck = false,
}: HintPanelProps) {
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState<HintLevel>(1);
  const [text, setText] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  /** 收起或卸载后，还没回来的请求不能再改面板内容。 */
  const sequence = useRef(0);

  useEffect(() => {
    return () => {
      sequence.current += 1;
    };
  }, []);

  async function ask(next: HintLevel) {
    const ticket = ++sequence.current;
    setOpen(true);
    setLevel(next);
    setText(null);
    setLoading(true);
    try {
      const hint = await request(next);
      if (sequence.current === ticket) setText(hint);
    } catch {
      // 限流、超时、网络错误都只是“暂时没想好”，不另外弹错误。
      if (sequence.current === ticket) setText(null);
    } finally {
      if (sequence.current === ticket) setLoading(false);
    }
  }

  function close() {
    sequence.current += 1;
    setOpen(false);
    setLevel(1);
    setText(null);
    setLoading(false);
  }

  const next = NEXT_LEVEL[level];
  const message = loading ? "想一想…" : text || "暂时没想好，先写下已知条件";
  return (
    <div className={`hint${className ? ` ${className}` : ""}`}>
      {open ? (
        <div className="hint-panel" role="status" aria-live="polite" aria-busy={loading || undefined}>
          <p className={`hint-text${loading ? " is-loading" : ""}`}>{message}</p>
          <div className="hint-actions">
            {!loading && !text && (
              <Button type="text" size="small" className="hint-retry" onClick={() => void ask(level)}>
                再试一次
              </Button>
            )}
            {!loading && text && next !== undefined && (
              <Button
                type="text"
                size="small"
                className="hint-more"
                disabled={disabled}
                onClick={() => void ask(next)}
              >
                再具体一点
              </Button>
            )}
            <Button type="text" size="small" className="hint-close" onClick={close}>
              收起
            </Button>
          </div>
        </div>
      ) : (
        <Button
          type="text"
          size="small"
          className="hint-trigger"
          icon={<BulbOutlined />}
          disabled={disabled}
          onClick={() => void ask(1)}
        >
          {label}
        </Button>
      )}
      {stuck && !open && <span className="hint-stuck">卡住了？可以要一个提示</span>}
    </div>
  );
}
