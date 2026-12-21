import type { MermaidProps } from "@ant-design/x";
import MarkdownRender, { setCustomComponents } from "markstream-react";
import { Suspense, lazy, memo } from "react";
import "markstream-react/index.css";
import "katex/dist/katex.min.css";

import { useIsDark } from "../hooks/useDarkMode";
import { GENERATIVE_LANGUAGES } from "../lib/openui/fence";
import { GenerativeUI } from "./GenerativeUI";

// mermaid 很大，第一次遇到图表才加载。
const Mermaid = lazy(() => import("@ant-design/x/es/mermaid"));
const CodeHighlighter = lazy(() => import("./MarkdownHighlighter"));

interface BlockProps {
  node: { language?: string; code: string; loading?: boolean };
  isDark?: boolean;
}

const MERMAID_LIGHT: MermaidProps["config"] = { theme: "default" };
const MERMAID_DARK: MermaidProps["config"] = { theme: "dark" };

/** 围栏后面的信息串（如 `python title="a.py"`）里，第一个词才是语言。 */
function languageOf(node: BlockProps["node"]): string {
  return (node.language ?? "").trim().split(/\s+/)[0].split(":")[0].toLowerCase();
}

function CodeBlock({ node, isDark }: BlockProps) {
  const lang = languageOf(node);
  if (GENERATIVE_LANGUAGES.has(lang)) return <GenerativeUI code={node.code} streaming={node.loading === true} />;
  const plain = <pre className="code-plain"><code>{node.code}</code></pre>;
  if (!lang) return plain;
  return (
    <Suspense fallback={plain}>
      <CodeHighlighter lang={lang} isDark={isDark}>{node.code}</CodeHighlighter>
    </Suspense>
  );
}

/** 图表写完才画：写到一半的 mermaid 语法通常不合法，先当代码显示。 */
function MermaidBlock({ node, isDark }: BlockProps) {
  const code = <CodeBlock node={{ ...node, language: "mermaid" }} isDark={isDark} />;
  if (node.loading) return code;
  return (
    <Suspense fallback={code}>
      <Mermaid config={isDark ? MERMAID_DARK : MERMAID_LIGHT}>{node.code}</Mermaid>
    </Suspense>
  );
}

// markstream 自带的代码块和 mermaid 渲染换成 Ant Design X 的组件。
const CUSTOM_ID = "chat";
setCustomComponents(CUSTOM_ID, { code_block: CodeBlock, mermaid: MermaidBlock });

interface MarkdownProps {
  children: string;
  /** 流式输出是否已结束；结束前，未闭合的公式、代码块等按"仍在输入"处理。 */
  final: boolean;
}

// 流式输出时每个字都会让整个消息列表重渲染；属性没变的历史回答不用重画。
export const Markdown = memo(function Markdown({ children, final }: MarkdownProps) {
  const isDark = useIsDark();
  return (
    <div className="markdown">
      <MarkdownRender
        content={children}
        final={final}
        isDark={isDark}
        customId={CUSTOM_ID}
        htmlPolicy="escape"
        fade={false}
      />
    </div>
  );
});
