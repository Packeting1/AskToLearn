/** iPhone 和 iPad（iPadOS 默认把自己报告成 Mac，用触点数区分）。 */
export function isIOSDevice(
  nav: Pick<Navigator, "userAgent" | "platform" | "maxTouchPoints"> = navigator,
): boolean {
  const iosAgent = /iPad|iPhone|iPod/.test(nav.userAgent);
  return iosAgent || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
}
