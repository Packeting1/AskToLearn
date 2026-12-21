import { Renderer, type ActionEvent } from "@openuidev/react-lang";
import { ThemeProvider } from "@openuidev/react-ui";
import "@openuidev/react-ui/index.css";
import { useCallback, useState } from "react";

import { actionOf } from "../lib/openui/actions";
import { studyLibrary } from "../lib/openui/library";
import { studyTheme } from "../lib/openui/theme";
import { openExternal } from "../lib/links";
import { LoadingInline } from "./Loading";
import "./GenerativeUI.css";

interface GenerativeRendererProps {
  code: string;
  /** 回答还在流式输出：代码没写完，界面随写随长。 */
  streaming: boolean;
  dark: boolean;
  /** 界面里的按钮「请 AI 继续」时调用；没传就不响应。 */
  onAsk?: (text: string) => void;
}

/** 渲染模型写的 openui-lang。单独成块，是为了让组件库和它的样式（约 360KB）等第一次用到界面时才加载。 */
export default function GenerativeRenderer({ code, streaming, dark, onAsk }: GenerativeRendererProps) {
  // null：解析结果还没回来，先什么都不显示，免得已写完的界面闪一下代码。
  const [drawn, setDrawn] = useState<boolean | null>(null);

  const onAction = useCallback(
    (event: ActionEvent) => {
      const action = actionOf(event);
      if (action?.kind === "ask") onAsk?.(action.text);
      else if (action?.kind === "open") openExternal(action.url);
    },
    [onAsk],
  );

  return (
    <ThemeProvider mode={dark ? "dark" : "light"} lightTheme={studyTheme}>
      <Renderer
        library={studyLibrary}
        response={code}
        isStreaming={streaming}
        onAction={onAction}
        onParseResult={(result) => setDrawn(result?.root != null)}
      />
      {/* 没有可画的内容：流式时是还没写到根，写完仍没有就是代码有误，把代码摆出来。 */}
      {drawn !== true && streaming && <LoadingInline>正在生成界面</LoadingInline>}
      {drawn === false && !streaming && (
        <pre className="code-plain">
          <code>{code}</code>
        </pre>
      )}
    </ThemeProvider>
  );
}
