import MarkdownRender from "markstream-react";
import { useSyncExternalStore } from "react";
import "markstream-react/index.css";
import "katex/dist/katex.min.css";

const DARK_QUERY = "(prefers-color-scheme: dark)";

function subscribeDark(onChange: () => void) {
  const media = window.matchMedia(DARK_QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function useIsDark(): boolean {
  return useSyncExternalStore(
    subscribeDark,
    () => window.matchMedia(DARK_QUERY).matches,
    () => false,
  );
}

interface MarkdownProps {
  children: string;
  /** 流式输出是否已结束；结束前，未闭合的公式、代码块等按"仍在输入"处理。 */
  final: boolean;
}

export function Markdown({ children, final }: MarkdownProps) {
  const isDark = useIsDark();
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
