import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Markdown } from "./Markdown";

function render(markdown: string, final = true) {
  return renderToStaticMarkup(<Markdown final={final}>{markdown}</Markdown>);
}

// KaTeX 在浏览器里按需异步加载，这里只检查公式有没有被识别成公式节点。
describe("Markdown", () => {
  it("识别行内和独立的 $ 公式", () => {
    const html = render("行内 $x^2$ 与独立公式：\n\n$$\n\\int_0^1 x\\,dx\n$$");
    expect(html).toContain("math-inline-wrapper");
    expect(html).toContain('data-node-type="math_block"');
  });

  it("识别 \\(...\\) 和 \\[...\\] 形式的公式", () => {
    const html = render("设 \\(x^2\\)，则\n\n\\[\ny = x^2\n\\]");
    expect(html).toContain("math-inline-wrapper");
    expect(html).toContain('data-node-type="math_block"');
  });

  it("渲染表格", () => {
    expect(render("| a | b |\n|---|---|\n| 1 | 2 |")).toContain("<table");
  });

  it("不会把原始 HTML 当作标签渲染", () => {
    const html = render('<script>alert(1)</script>\n\n<b onclick="x()">hi</b>');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("onclick");
    expect(html).toContain("&lt;script&gt;");
  });
});
