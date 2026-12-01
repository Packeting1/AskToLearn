import { useRef, useState } from "react";

import type { CropRect } from "../lib/fileViewer";

const MIN_CROP_PX = 12;

interface Corner {
  x: number;
  y: number;
}

function rectBetween(from: Corner, to: Corner): CropRect {
  return {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    width: Math.abs(to.x - from.x),
    height: Math.abs(to.y - from.y),
  };
}

/** 在内容上拉一个框，松手就把这块交给调用方。 */
export function CropOverlay({ onCrop }: { onCrop: (rect: CropRect) => void }) {
  const [rect, setRect] = useState<CropRect>();
  const start = useRef<Corner | undefined>(undefined);

  function pointOf(event: React.PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(box.width, Math.max(0, event.clientX - box.left)),
      y: Math.min(box.height, Math.max(0, event.clientY - box.top)),
    };
  }

  return (
    <div
      className="crop-overlay"
      onPointerDown={(event) => {
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // 合成事件或老浏览器拿不到指针捕获，按坐标画就行。
        }
        start.current = pointOf(event);
        setRect(undefined);
      }}
      onPointerMove={(event) => {
        const from = start.current;
        if (!from) return;
        setRect(rectBetween(from, pointOf(event)));
      }}
      onPointerUp={(event) => {
        const from = start.current;
        start.current = undefined;
        if (!from) return;
        const box = rectBetween(from, pointOf(event));
        setRect(undefined);
        if (box.width >= MIN_CROP_PX && box.height >= MIN_CROP_PX) onCrop(box);
      }}
      // 系统手势或切到后台会取消指针；不清掉的话，之后悬停也会拉出一个没按下的框。
      onPointerCancel={() => {
        start.current = undefined;
        setRect(undefined);
      }}
    >
      {rect && (
        <div
          className="crop-rect"
          style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
        />
      )}
    </div>
  );
}
