/// <reference types="node" />
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  MAX_VISUAL_BYTES,
  VISUAL_CHANNEL,
  buildVisualDoc,
  clampVisualHeight,
  isRenderableVisual,
  readVisualMessage,
  themeMessage,
} from "./visualDoc";

const CSP_META = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/;

describe("buildVisualDoc", () => {
  it("CSP 在最前面，断网且只许内联脚本、样式和 data 图片", () => {
    const doc = buildVisualDoc("<p>hi</p>", "light");
    expect(doc.startsWith("<!doctype html><html><head><meta http-equiv=")).toBe(true);
    const policy = CSP_META.exec(doc)![1];
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("script-src 'unsafe-inline'");
    expect(policy).toContain("style-src 'unsafe-inline'");
    expect(policy).toContain("img-src data:");
    expect(doc.indexOf("Content-Security-Policy")).toBeLessThan(doc.indexOf("<script>"));
    expect(doc.indexOf("Content-Security-Policy")).toBeLessThan(doc.indexOf("<p>hi</p>"));
  });

  it("片段和完整文档都原样接在我们的头后面", () => {
    const fragment = "<svg></svg>";
    expect(buildVisualDoc(fragment, "light").endsWith(fragment)).toBe(true);

    const full = "<!doctype html><html><head><title>t</title></head><body><b>x</b></body></html>";
    const doc = buildVisualDoc(full, "dark");
    expect(doc.endsWith(full)).toBe(true);
    expect(doc.match(/Content-Security-Policy/g)).toHaveLength(1);
  });

  it("模型自带放宽的 CSP meta 排在我们后面，浏览器取各条策略的交集，放不宽", () => {
    const evil =
      '<meta http-equiv="Content-Security-Policy" content="default-src *; script-src *; connect-src *">';
    const doc = buildVisualDoc(evil + "<p>x</p>", "light");
    const metas = [...doc.matchAll(/<meta http-equiv="Content-Security-Policy"/g)];
    expect(metas).toHaveLength(2);
    expect(metas[0].index).toBe(doc.indexOf("<meta"));
    expect(metas[0].index).toBeLessThan(doc.indexOf(evil));
  });

  it("带着把过高的 svg 压回窗口的脚本，并在加载和窗口变化时运行", () => {
    const doc = buildVisualDoc("", "light");
    expect(doc).toContain("style.maxHeight");
    expect(doc).toContain('addEventListener("resize", fit)');
    expect(doc.indexOf("style.maxHeight")).toBeLessThan(doc.indexOf("</script>"));
  });

  it("把当前主题的变量和 color-scheme 写进文档", () => {
    const light = buildVisualDoc("", "light");
    expect(light).toContain("--bg: #ffffff;");
    expect(light).toContain("--accent: #007aff;");
    expect(light).toContain("color-scheme: light;");

    const dark = buildVisualDoc("", "dark");
    expect(dark).toContain("--bg: #1c1c1e;");
    expect(dark).toContain("--accent: #0a84ff;");
    expect(dark).toContain("color-scheme: dark;");
    for (const name of ["--bg", "--fg", "--muted", "--accent", "--border"]) {
      expect(dark).toContain(name + ":");
    }
  });

  it("body 有触控和字号的基础样式，背景透明", () => {
    const doc = buildVisualDoc("", "light");
    expect(doc).toContain("touch-action: manipulation");
    expect(doc).toContain("-webkit-text-size-adjust: 100%");
    expect(doc).toContain("margin: 0");
    expect(doc).toContain("background: transparent");
  });
});

const appCss = readFileSync(new URL("../App.css", import.meta.url), "utf8");

/** 图示的变量对应 App.css 里的哪个变量；`--fg` 来自 antd 的默认文字色，App.css 里没有，不在此列。 */
const CSS_SOURCE: Record<string, string> = {
  "--bg": "--panel",
  "--muted": "--muted",
  "--accent": "--user-bubble",
  "--border": "--border",
};

function cssVariables(selector: RegExp): Map<string, string> {
  const block = selector.exec(appCss);
  if (!block) throw new Error(`App.css 里找不到 ${selector}`);
  return new Map([...block[1].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

describe("THEMES 与 App.css", () => {
  const sources = {
    light: /^:root\s*\{([^}]*)\}/m,
    dark: /^:root\[data-theme="dark"\]\s*\{([^}]*)\}/m,
  } as const;

  for (const theme of ["light", "dark"] as const) {
    it(`${theme} 主题的颜色和 App.css 一致`, () => {
      const css = cssVariables(sources[theme]);
      const vars = themeMessage(theme).vars;
      for (const [name, source] of Object.entries(CSS_SOURCE)) {
        expect(css.get(source), `App.css 缺 ${source}`).toBeDefined();
        expect(vars[name], `${theme} 的 ${name} 应与 App.css 的 ${source} 一致`).toBe(css.get(source));
      }
    });
  }
});

describe("themeMessage", () => {
  it("带上整套变量，沙箱页据此更新", () => {
    const message = themeMessage("dark");
    expect(message).toMatchObject({ channel: VISUAL_CHANNEL, kind: "theme", scheme: "dark" });
    expect(message.vars["--bg"]).toBe("#1c1c1e");
  });
});

describe("readVisualMessage", () => {
  it("只认本通道的 ready 和 error", () => {
    expect(readVisualMessage({ channel: VISUAL_CHANNEL, kind: "ready" })).toBe("ready");
    expect(readVisualMessage({ channel: VISUAL_CHANNEL, kind: "error", detail: "x" })).toBe("error");
    expect(readVisualMessage({ channel: VISUAL_CHANNEL, kind: "theme" })).toBeUndefined();
    expect(readVisualMessage({ channel: "other", kind: "ready" })).toBeUndefined();
    expect(readVisualMessage("ready")).toBeUndefined();
    expect(readVisualMessage(null)).toBeUndefined();
  });
});

describe("clampVisualHeight / isRenderableVisual", () => {
  it("高度夹在 200 到 600，非数字用默认值", () => {
    expect(clampVisualHeight(50)).toBe(200);
    expect(clampVisualHeight(900)).toBe(600);
    expect(clampVisualHeight(333.4)).toBe(333);
    expect(clampVisualHeight(Number.NaN)).toBe(320);
  });

  it("空内容和超过 20KB（按字节）的内容无效", () => {
    expect(isRenderableVisual("")).toBe(false);
    expect(isRenderableVisual("  \n ")).toBe(false);
    expect(isRenderableVisual("<p>ok</p>")).toBe(true);
    expect(isRenderableVisual("a".repeat(MAX_VISUAL_BYTES))).toBe(true);
    expect(isRenderableVisual("a".repeat(MAX_VISUAL_BYTES + 1))).toBe(false);
    expect(isRenderableVisual("图".repeat(MAX_VISUAL_BYTES / 3 + 1))).toBe(false);
  });
});
