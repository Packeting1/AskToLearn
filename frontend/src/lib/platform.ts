/** 在 Tauri 的 webview 里运行（桌面端和 iPad 端），而不是普通浏览器。 */
export function inTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** 主要输入方式是手指（或触控笔）：手机、平板。 */
export function isTouchDevice(
  win: Pick<Window, "matchMedia"> | undefined = typeof window === "undefined" ? undefined : window,
): boolean {
  return typeof win?.matchMedia === "function" && win.matchMedia("(pointer: coarse)").matches;
}

/** iPhone 和 iPad（iPadOS 默认把自己报告成 Mac，用触点数区分）。 */
export function isIOSDevice(
  nav: Pick<Navigator, "userAgent" | "platform" | "maxTouchPoints"> = navigator,
): boolean {
  const iosAgent = /iPad|iPhone|iPod/.test(nav.userAgent);
  return iosAgent || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
}
