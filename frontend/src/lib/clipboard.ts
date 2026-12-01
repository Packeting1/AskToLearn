/**
 * 剪贴板 API 要安全上下文和权限，老 WebView 还会拒绝；退回临时 textarea 的复制。
 * 这个退路也得在用户点击的调用栈里跑，所以同步执行。
 */
export function legacyCopy(text: string): boolean {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  let copied: boolean;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  area.remove();
  return copied;
}

/** 复制一段文字，返回是否成功。 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 权限被拒或不是安全上下文，走下面的退路。
  }
  return legacyCopy(text);
}
