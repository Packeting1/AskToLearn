import type { CSSProperties, ReactNode } from "react";
import "../styles/loading.css";

const SPOKES = Array.from({ length: 12 }, (_, index) => index);

interface SpinnerProps {
  /** 边长，像素。 */
  size?: number;
  className?: string;
}

/** iOS 的菊花：12 根辐条依次淡出，颜色跟随文字色。减弱动态效果时改成缓慢的明暗呼吸。 */
export function Loading({ size = 16, className }: SpinnerProps) {
  return (
    <span
      className={`loading-spinner${className ? ` ${className}` : ""}`}
      style={{ "--loading-size": `${size}px` } as CSSProperties}
      aria-hidden="true"
    >
      {SPOKES.map((index) => (
        <i key={index} style={{ "--i": index } as CSSProperties} />
      ))}
    </span>
  );
}

interface BlockProps {
  /** 转圈旁边的一句说明；不写就只有转圈。 */
  label?: string;
  size?: number;
  className?: string;
}

/** 在容器里水平垂直居中的加载占位。 */
export function LoadingBlock({ label, size = 28, className }: BlockProps) {
  return (
    <div className={`loading-block${className ? ` ${className}` : ""}`} role="status" aria-live="polite">
      <Loading size={size} />
      {label ? <span className="loading-label">{label}</span> : <span className="loading-sr">加载中</span>}
    </div>
  );
}

/**
 * 盖在旧内容上的加载层：内容保留不闪白，转圈钉在当前可见区域的中部。
 * 放在一个 `position: relative` 的容器里。
 */
export function LoadingCover({ label }: { label?: string }) {
  return (
    <div className="loading-cover">
      <div className="loading-pin">
        <LoadingBlock label={label} />
      </div>
    </div>
  );
}

/** 一行的加载提示：转圈加一句话，用在按钮旁或段落里。 */
export function LoadingInline({ children }: { children: ReactNode }) {
  return (
    <span className="loading-inline" role="status" aria-live="polite">
      <Loading size={14} />
      <span>{children}</span>
    </span>
  );
}

interface SkeletonProps {
  /** 条的宽度，百分比或像素；默认整行。 */
  width?: string | number;
  height?: number;
  /** 圆角用 pill（胶囊）还是小圆角。 */
  shape?: "bar" | "pill" | "block";
  className?: string;
}

/** 骨架条：淡淡的流光从左扫到右；减弱动态效果时静止。 */
export function Skeleton({ width = "100%", height = 14, shape = "bar", className }: SkeletonProps) {
  return (
    <span
      className={`skeleton skeleton-${shape}${className ? ` ${className}` : ""}`}
      style={{ width, height }}
      aria-hidden="true"
    />
  );
}

/** 一整块内容首次加载时的占位：容器标 `aria-busy`，里面的骨架条对读屏隐藏。 */
export function SkeletonGroup({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`skeleton-group${className ? ` ${className}` : ""}`}
      role="status"
      aria-busy="true"
      aria-label={label}
    >
      {children}
    </div>
  );
}
