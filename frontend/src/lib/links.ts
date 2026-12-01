import { openUrl } from "@tauri-apps/plugin-opener";

function inTauri(): boolean {
  return "__TAURI_INTERNALS__" in window;
}

/**
 * 桌面应用的窗口不会处理 `target="_blank"`：回答里的链接和参考来源点了没反应。
 * 在这里统一拦下 http(s) 链接，交给系统浏览器打开。浏览器里不用拦，保持原样。
 * 返回取消监听的函数。
 */
export function openLinksExternally(): () => void {
  if (!inTauri()) return () => {};
  const onClick = (event: MouseEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    const anchor = target?.closest<HTMLAnchorElement>("a[href]");
    if (!anchor || !/^https?:$/.test(anchor.protocol)) return;
    event.preventDefault();
    void openUrl(anchor.href);
  };
  document.addEventListener("click", onClick);
  return () => document.removeEventListener("click", onClick);
}
