import MarkdownRender from "markstream-react";
import "markstream-react/index.css";
import "katex/dist/katex.min.css";

import { useDarkMode } from "../hooks/useDarkMode";

interface MarkdownProps {
  children: string;
  /** 流式输出是否已结束；结束前，未闭合的公式、代码块等按"仍在输入"处理。 */
  final: boolean;
}

export function Markdown({ children, final }: MarkdownProps) {
  const isDark = useDarkMode();
  return (
    <div className="markdown">
      <MarkdownRender
        content={children}
        final={final}
        isDark={isDark}
        htmlPolicy="escape"
        fade={false}
      />
    </div>
  );
}
