export type VisualTheme = "light" | "dark";

export const MAX_VISUAL_BYTES = 20 * 1024;
export const DEFAULT_VISUAL_HEIGHT = 320;
const MIN_HEIGHT = 200;
const MAX_HEIGHT = 600;

/** iframe 里的页面和父页互传消息用的标记；沙箱页的 origin 是 "null"，只能靠这个标记加 source 区分。 */
export const VISUAL_CHANNEL = "asktolearn-visual";

// 颜色和 App.css 里两套主题的值一致（iOS 系统色）；iframe 里读不到父页的 CSS，所以在这里再写一份。
const THEMES: Record<VisualTheme, Record<string, string>> = {
  light: {
    "--bg": "#ffffff",
    "--fg": "rgb(0 0 0 / 88%)",
    "--muted": "rgb(60 60 67 / 62%)",
    "--accent": "#007aff",
    "--border": "rgb(60 60 67 / 16%)",
  },
  dark: {
    "--bg": "#1c1c1e",
    "--fg": "rgb(255 255 255 / 85%)",
    "--muted": "rgb(235 235 245 / 60%)",
    "--accent": "#0a84ff",
    "--border": "rgb(84 84 88 / 55%)",
  },
};

// meta 里的 CSP 不支持 frame-ancestors，但 base-uri 可以：模型的 <base> 不能把相对地址改指到别处。
const CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'";

const FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif';

// 在模型的脚本之前运行：模型的脚本一开始就抛错，也要能报上去。
// fit：窗口高度是固定的，而 svg 写 width:100% 时高度跟着宽度走（iPad 上很宽），
// 整张图会被撑到窗口之外、下半截看不见。内容超高时把最大的那张 svg 压回窗口里（viewBox 会等比缩放居中）。
const BRIDGE = `(function () {
  var post = function (kind, detail) {
    try { parent.postMessage({ channel: "${VISUAL_CHANNEL}", kind: kind, detail: detail }, "*"); } catch (e) {}
  };
  var fitted = null, before = "";
  var fit = function () {
    if (fitted) { fitted.style.maxHeight = before; fitted = null; }
    var root = document.documentElement;
    var over = root.scrollHeight - root.clientHeight;
    if (over <= 1) return;
    var best = null, bestH = 0, all = document.querySelectorAll("svg");
    for (var i = 0; i < all.length; i++) {
      var h = all[i].getBoundingClientRect().height;
      if (h > bestH) { best = all[i]; bestH = h; }
    }
    if (!best) return;
    fitted = best; before = best.style.maxHeight;
    best.style.maxHeight = Math.max(80, Math.floor(bestH - over)) + "px";
  };
  addEventListener("error", function (e) { post("error", String(e.message)); });
  addEventListener("unhandledrejection", function (e) { post("error", String(e.reason)); });
  addEventListener("load", function () { post("ready"); fit(); setTimeout(fit, 300); });
  addEventListener("resize", fit);
  addEventListener("message", function (e) {
    var d = e.data;
    if (e.source !== parent || !d || d.channel !== "${VISUAL_CHANNEL}" || d.kind !== "theme") return;
    var root = document.documentElement;
    for (var k in d.vars) root.style.setProperty(k, d.vars[k]);
    root.style.colorScheme = d.scheme;
  });
})();`;

/** 认出沙箱页发来的消息；别的消息（含模型自己的脚本发的）返回 undefined。 */
export function readVisualMessage(data: unknown): "ready" | "error" | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { channel, kind } = data as { channel?: unknown; kind?: unknown };
  if (channel !== VISUAL_CHANNEL) return undefined;
  return kind === "ready" || kind === "error" ? kind : undefined;
}

export function clampVisualHeight(height: number): number {
  if (!Number.isFinite(height)) return DEFAULT_VISUAL_HEIGHT;
  return Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(height)));
}

export function isRenderableVisual(html: string): boolean {
  if (!html.trim()) return false;
  return new TextEncoder().encode(html).length <= MAX_VISUAL_BYTES;
}

/** 主题切换时发给 iframe 的消息：只改 CSS 变量，页面和图形的交互状态原样保留。 */
export function themeMessage(theme: VisualTheme) {
  return { channel: VISUAL_CHANNEL, kind: "theme", scheme: theme, vars: THEMES[theme] };
}

/**
 * 拼出完整的 srcdoc。我们的 head 在最前面且不闭合，模型给的内容原样接在后面：
 * 它自带的 doctype、html、head 标签按 HTML 解析规则会被并入或忽略，所以片段和完整文档都稳；
 * 它再放 CSP 的 meta 也只会和我们的取交集，放不宽。
 */
export function buildVisualDoc(html: string, theme: VisualTheme): string {
  const vars = Object.entries(THEMES[theme])
    .map(([name, value]) => `${name}: ${value};`)
    .join(" ");
  return [
    "<!doctype html><html><head>",
    `<meta http-equiv="Content-Security-Policy" content="${CSP}">`,
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<meta name="color-scheme" content="${theme}">`,
    `<style>:root { ${vars} color-scheme: ${theme}; } input[type=range] { margin-left: 0; margin-right: 0; } body { margin: 0; background: transparent; color: var(--fg); font: 14px/1.5 ${FONT_STACK}; touch-action: manipulation; -webkit-text-size-adjust: 100%; }</style>`,
    `<script>${BRIDGE}</script>`,
    html,
  ].join("");
}
