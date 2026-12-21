import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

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

  // 高亮用的语法库是按需异步加载的：第一次渲染先显示纯文本，加载完再显示着色后的代码。
  it("代码块按语言高亮，别名（py）也认", async () => {
    await import("./MarkdownHighlighter");
    await vi.waitFor(() => {
      // 关键字被单独包成了带颜色的 <span>。
      expect(render("```py\ndef f():\n    return 1\n```")).toContain(">return</span>");
    }, { timeout: 10_000 });
  }, 20_000);

  it("没写语言的代码块原样显示，不套高亮", () => {
    const html = render("```\n1 + 1 = 2\n```");
    expect(html).toContain('class="code-plain"');
    expect(html).not.toContain("ant-codeHighlighter");
  });

  it("mermaid 写到一半时当代码显示，不去画图", () => {
    const html = render("```mermaid\ngraph TD\n  A-->B", false);
    expect(html).toMatch(/<code\b/);
    expect(html).toContain("graph");
    expect(html).not.toContain("ant-mermaid");
  });

  it("openui 围栏交给生成式界面，不当成代码块显示", () => {
    const html = render("先看图：\n\n```openui\nroot = Stack([])\n```\n\n再看结论。");
    expect(html).toContain('class="genui"');
    expect(html).not.toContain("root = Stack");
    expect(html).toContain("再看结论");
  });

  it("不会把原始 HTML 当作标签渲染", () => {
    const html = render('<script>alert(1)</script>\n\n<b onclick="x()">hi</b>');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("onclick");
    expect(html).toContain("&lt;script&gt;");
  });
});
