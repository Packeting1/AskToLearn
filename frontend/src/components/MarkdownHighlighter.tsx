import CodeHighlighter from "@ant-design/x/es/code-highlighter";
import { oneDark } from "react-syntax-highlighter/dist/esm/styles/prism";

const HIGHLIGHT_DARK = {
  style: {
    ...oneDark,
    'pre[class*="language-"]': { ...oneDark['pre[class*="language-"]'], margin: 0 },
  },
};

export default function MarkdownHighlighter({
  lang, isDark, children,
}: {
  lang: string;
  isDark?: boolean;
  children: string;
}) {
  return (
    <CodeHighlighter
      lang={lang}
      // 完整模式保留 js、py 等常用别名。
      prismLightMode={false}
      highlightProps={isDark ? HIGHLIGHT_DARK : undefined}
    >
      {children}
    </CodeHighlighter>
  );
}
