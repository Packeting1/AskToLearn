import { useEffect, useRef, useState } from "react";
import "../styles/number-strip.css";
import { BottomSheet } from "./BottomSheet";

export interface NumberItem {
  key: string;
  label: string | number;
  /** 读屏用的完整说法，如「第 3 题（已标记）」。 */
  aria: string;
  current?: boolean;
  /** 状态类名（is-done / is-answered / is-marked），样式由调用方的页面给。 */
  state?: string;
}

interface GridProps {
  items: NumberItem[];
  onSelect: (index: number) => void;
  /** 调用方给的额外类名，测试和页面样式靠它认。 */
  chipClass?: string;
  label: string;
}

/** 一行和一个网格共用同一颗题号，类名和 aria 只在这里定一次。 */
function chips(items: NumberItem[], onSelect: (index: number) => void, chipClass: string) {
  return items.map((item, index) => (
    <button
      key={item.key}
      type="button"
      className={`number-chip ${chipClass} ${item.state ?? ""}${item.current ? " is-current" : ""}`.trim()}
      aria-label={item.aria}
      aria-current={item.current ? "true" : undefined}
      onClick={() => onSelect(index)}
    >
      {item.label}
    </button>
  ));
}

/** 题号网格：自动按宽度排列，每个格子 44pt。 */
export function NumberGrid({ items, onSelect, chipClass = "", label }: GridProps) {
  return (
    <nav className="number-grid" aria-label={label}>
      {chips(items, onSelect, chipClass)}
    </nav>
  );
}

interface StripProps extends GridProps {
  /** 「全部」面板的标题。 */
  sheetTitle: string;
  /** 「全部」按钮旁的进度，如「3 / 38」。 */
  progress: string;
}

/**
 * 一行可横向滑动的题号，当前题自动滚到中间；右边的「全部」打开底部面板看完整网格。
 * 手机上 40 多个题号不再占掉半屏。
 */
export function NumberStrip({ items, onSelect, chipClass = "", label, sheetTitle, progress }: StripProps) {
  const [all, setAll] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const current = items.findIndex((item) => item.current);

  // 切换题目、旋转、抽屉宽度变化后都重新把当前题滚到中间；ResizeObserver 在测试环境里可能没有。
  useEffect(() => {
    const row = scroller.current;
    if (!row) return;
    let frame: number | undefined;
    const center = () => {
      const chip = row.children[current] as HTMLElement | undefined;
      if (!chip || typeof row.scrollTo !== "function") return;
      const reduce =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      row.scrollTo({
        left: chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2,
        behavior: reduce ? "auto" : "smooth",
      });
    };
    const schedule = () => {
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        center();
      });
    };
    schedule();
    window.addEventListener("resize", schedule);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : undefined;
    observer?.observe(row);
    return () => {
      window.removeEventListener("resize", schedule);
      observer?.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [current]);

  return (
    <div className="number-strip">
      <nav ref={scroller} className="number-strip-row" aria-label={label}>
        {chips(items, onSelect, chipClass)}
      </nav>
      <button type="button" className="number-all" aria-haspopup="dialog" onClick={() => setAll(true)}>
        <span className="number-all-progress">{progress}</span>
        <span>全部</span>
      </button>
      <BottomSheet open={all} onClose={() => setAll(false)} title={sheetTitle}>
        <NumberGrid
          items={items}
          label={label}
          chipClass={chipClass}
          onSelect={(index) => {
            setAll(false);
            onSelect(index);
          }}
        />
      </BottomSheet>
    </div>
  );
}
