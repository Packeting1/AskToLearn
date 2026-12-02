import { type CSSProperties, Fragment, type ReactNode, useId, useState } from "react";

import { splitFold, toneOf } from "../../lib/examResult";

/** 折叠区：用 grid-template-rows 0fr → 1fr 做展开，不动高度；收起时 inert，键盘和读屏都够不到。 */
export function Fold({
  open,
  id,
  lazy = false,
  children,
}: {
  open: boolean;
  id?: string;
  /** 第一次展开前不渲染内容（题干、解析里的公式和题图开销不小）。 */
  lazy?: boolean;
  children: ReactNode;
}) {
  const [seen, setSeen] = useState(open);
  if (open && !seen) setSeen(true);
  return (
    <div id={id} className="exam-result-fold" data-open={open} inert={!open}>
      <div className="exam-result-fold-inner">{!lazy || seen ? children : null}</div>
    </div>
  );
}

interface MeterProps {
  label: string;
  value: string;
  /** 0–1；条用 scaleX 长出来，不动宽度。 */
  ratio: number;
  note?: string;
  /** 按得分率着色；用时条这类没有好坏的不传。 */
  tone?: boolean;
}

/** 一项：名字完整显示（换行，不省略）、右边等宽数字、下面一条细横条。 */
export function Meter({ label, value, ratio, note, tone = false }: MeterProps) {
  return (
    <li className="exam-result-meter" data-tone={tone ? toneOf(ratio) : undefined}>
      <span className="exam-result-meter-label">{label}</span>
      <span className="exam-result-meter-value">{value}</span>
      <span className="exam-result-meter-track" aria-hidden="true">
        <span className="exam-result-meter-fill" style={{ "--ratio": ratio } as CSSProperties} />
      </span>
      {note && <span className="exam-result-meter-note">{note}</span>}
    </li>
  );
}

interface FoldedListProps<T> {
  items: T[];
  className: string;
  itemKey: (item: T) => string;
  /** 返回一个 <li>。 */
  render: (item: T) => ReactNode;
  limit?: number;
}

/** 前几项直接显示，其余收在「展开全部 N 项」后面。 */
export function FoldedList<T>({ items, className, itemKey, render, limit }: FoldedListProps<T>) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const { head, rest } = splitFold(items, limit);
  return (
    <>
      <ul className={className}>
        {head.map((item) => (
          <Fragment key={itemKey(item)}>{render(item)}</Fragment>
        ))}
      </ul>
      {rest.length > 0 && (
        <>
          <Fold open={open} id={id}>
            <ul className={className}>
              {rest.map((item) => (
                <Fragment key={itemKey(item)}>{render(item)}</Fragment>
              ))}
            </ul>
          </Fold>
          <button
            type="button"
            className="exam-result-more"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? "收起" : `展开全部 ${items.length} 项`}
          </button>
        </>
      )}
    </>
  );
}
