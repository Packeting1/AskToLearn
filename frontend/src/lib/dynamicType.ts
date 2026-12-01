/** iOS "动态字体"里 Body 的默认字号（"大"档），界面的字号以它为 1 倍。 */
const DEFAULT_BODY_PX = 17;
const MIN_SCALE = 0.85;
const MAX_SCALE = 1.6;

/** 把系统给 Body 的字号换算成界面该放大多少倍；量不出来（不是 iOS）时按 1 倍。 */
export function scaleFromBodySize(px: number): number {
  if (!Number.isFinite(px) || px <= 0) return 1;
  const scale = Math.round((px / DEFAULT_BODY_PX) * 100) / 100;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

/**
 * 读出系统当前给 Body 的字号。-apple-system-body 只有 iOS / iPadOS 的 WebKit 认识，
 * 它会跟着"设置 → 显示与亮度 → 文字大小"变；别处不认识时会落回继承来的字号，所以只在 iOS 上调用。
 */
export function measureBodyFont(doc: Document = document): number {
  const probe = doc.createElement("span");
  probe.textContent = "A";
  probe.style.cssText = "position:absolute;visibility:hidden;font:-apple-system-body";
  doc.body.appendChild(probe);
  const size = parseFloat(doc.defaultView?.getComputedStyle(probe).fontSize ?? "");
  probe.remove();
  return size;
}
