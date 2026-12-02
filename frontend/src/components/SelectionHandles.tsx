import { createPortal } from "react-dom";

import type { PendingSelection } from "../hooks/useSelectionQuote";

/**
 * 触屏自选的选区：每一行一层浅色底，两端各一颗可以拖的圆点。
 * CSS Custom Highlight API 在部分 WebView 里不上色，所以底色直接用 Range 的矩形铺。
 * 位置都是视口坐标，挂在 body 上（固定定位），不跟着消息区滚动或缩放。
 * 按下圆点由 `useSelectionQuote` 接住，这里只管画。
 */
export function SelectionHandles({ pending }: { pending?: PendingSelection }) {
  if (!pending) return null;
  const bands = pending.rects ?? [];
  const handles = pending.handles;
  if (bands.length === 0 && !handles) return null;
  return createPortal(
    <div className="selection-handles" aria-hidden="true">
      {bands.map((rect, index) => (
        <span
          key={index}
          className="selection-band"
          style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
        />
      ))}
      {handles && (
        <>
          <span
            className="selection-handle"
            data-quote-handle="start"
            style={{ left: handles.start.x, top: handles.start.y }}
          />
          <span
            className="selection-handle"
            data-quote-handle="end"
            style={{ left: handles.end.x, top: handles.end.y }}
          />
        </>
      )}
    </div>,
    document.body,
  );
}
