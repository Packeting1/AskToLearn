import type { DailyWrapText } from "../lib/wrap";
import "../styles/daily-wrap.css";

export interface DailyWrapProps {
  wrap: DailyWrapText;
  onDismiss: () => void;
}

function withPrefix(value: string): string | undefined {
  const text = value.trim();
  if (!text) return undefined;
  return /^明天先做[：:]/.test(text) ? text : `明天先做：${text}`;
}

/**
 * 一天结束时的三行小卡：完成了什么、还欠什么、明天先做什么。
 * 内容静止，不做入场动画；关闭交给外面的 coach.dismiss。
 */
export function DailyWrap({ wrap, onDismiss }: DailyWrapProps) {
  const next = withPrefix(wrap.next);
  return (
    <section className="daily-wrap" aria-label="今天收个尾">
      <div className="daily-wrap-head">
        <strong className="daily-wrap-title">今天收个尾</strong>
        <button type="button" className="daily-wrap-dismiss" onClick={onDismiss}>
          知道了
        </button>
      </div>
      <div className="daily-wrap-lines">
        <p className="daily-wrap-line">{wrap.done}</p>
        <p className="daily-wrap-line">{wrap.owed}</p>
        {next && <p className="daily-wrap-line daily-wrap-next">{next}</p>}
      </div>
    </section>
  );
}
