import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";

import { columnsForOptions } from "../lib/optionLayout";

/** 去掉 Markdown 标记，按纯文字量宽度；公式源码通常比渲染结果长，按长的算更保守。 */
function plainText(label: string): string {
  return label
    .replace(/[\\$*_`#>{}[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function measureText(label: string, element: HTMLElement): number {
  const text = plainText(label) || label;
  const style = window.getComputedStyle(element);
  const size = Number.parseFloat(style.fontSize) || 16;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) return text.length * size * 0.62;
  context.font = `${style.fontStyle} ${style.fontWeight} ${size}px ${style.fontFamily}`;
  return context.measureText(text).width;
}

interface OptionColumnsOptions {
  /** 每条选项除文字外占的宽度（字母、内边距、边框）。 */
  extra?: number;
  gap?: number;
  /** 关闭时不测量，直接一行一个；仍遵守 Hooks 规则。 */
  enabled?: boolean;
}

/**
 * 按容器宽度和选项文字长度算列数，写进 `--option-columns`。
 * 只返回能整除选项数的列数，末行不会被拆成孤立的一个。
 */
export function useOptionColumns(
  labels: string[],
  { extra = 48, gap = 8, enabled = true }: OptionColumnsOptions = {},
) {
  const ref = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(1);
  // 选项内容不变时不重新测量（输入框每敲一个字都会重渲染，但选项没变）。
  const key = labels.join("\u0000");
  const latest = useRef(labels);
  useLayoutEffect(() => {
    latest.current = labels;
  }, [labels]);

  useLayoutEffect(() => {
    const current = latest.current;
    if (!enabled || current.length === 0) return;
    const element = ref.current;
    if (!element) return;

    let frame = 0;
    const compute = () => {
      frame = 0;
      const available = element.clientWidth;
      if (!available) return;
      const widest = current.reduce((width, label) => Math.max(width, measureText(label, element)), 0);
      const next = columnsForOptions({
        count: current.length,
        available,
        maxTextWidth: widest,
        textExtra: extra,
        gap,
      });
      setColumns((previous) => (previous === next ? previous : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(compute);
    };

    compute();
    if (typeof ResizeObserver === "function") {
      const observer = new ResizeObserver(schedule);
      observer.observe(element);
      return () => {
        cancelAnimationFrame(frame);
        observer.disconnect();
      };
    }
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
    };
  }, [key, extra, gap, enabled]);

  return {
    ref,
    columns,
    /** 传给元素：`<div ref={ref} style={style}>`。 */
    style: { "--option-columns": columns } as CSSProperties,
  };
}
