/**
 * 调用系统打印，返回打印对话框是不是真的出来了。
 * iOS 的 WKWebView（Tauri 的 iPad 端）里 window.print() 既不弹窗也不报错，
 * 只能看 beforeprint 有没有触发；桌面浏览器和 WebView2 会在对话框阻塞页面之前同步触发它。
 */
export function requestPrint(win: Window = window, waitMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (started: boolean) => {
      clearTimeout(timer);
      win.removeEventListener("beforeprint", onBeforePrint);
      resolve(started);
    };
    const onBeforePrint = () => finish(true);
    const timer = setTimeout(() => finish(false), waitMs);
    win.addEventListener("beforeprint", onBeforePrint);
    try {
      win.print();
    } catch {
      finish(false);
    }
  });
}
