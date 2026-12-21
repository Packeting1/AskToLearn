import { Component, Suspense, createContext, lazy, memo, useContext, useEffect, useMemo, useRef } from "react";
import type { ErrorInfo, ReactNode } from "react";

import { useIsDark } from "../hooks/useDarkMode";
import { LoadingInline } from "./Loading";

// 组件库和样式很大，第一次遇到界面才加载（和 Mermaid 一样）。
const GenerativeRenderer = lazy(() => import("./GenerativeRenderer"));

interface GenerativeActions {
  /** 界面里的按钮请 AI 继续：把这句话当作学生的下一条提问发出去。 */
  onAsk?: (text: string) => void;
}

export const GenerativeActionsContext = createContext<GenerativeActions>({});

/** 把「请 AI 继续」交给下面所有的界面；回调变了也不换 context 值，免得每个字都让界面重画。 */
export function GenerativeActionsProvider({ onAsk, children }: GenerativeActions & { children: ReactNode }) {
  const latest = useRef(onAsk);
  useEffect(() => {
    latest.current = onAsk;
  });
  const value = useMemo(() => ({ onAsk: (text: string) => latest.current?.(text) }), []);
  return <GenerativeActionsContext.Provider value={value}>{children}</GenerativeActionsContext.Provider>;
}

function PlainCode({ code }: { code: string }) {
  return (
    <pre className="code-plain">
      <code>{code}</code>
    </pre>
  );
}

/** 渲染出错（或组件库没加载下来）时退回显示代码，不让整条回答跟着挂。 */
class Boundary extends Component<{ code: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.warn("生成式界面渲染失败", error, info.componentStack);
  }

  componentDidUpdate(previous: { code: string }) {
    // 代码在流式里还会变，换了内容就再试一次。
    if (this.state.failed && previous.code !== this.props.code) this.setState({ failed: false });
  }

  render() {
    return this.state.failed ? <PlainCode code={this.props.code} /> : this.props.children;
  }
}

interface GenerativeUIProps {
  /** 围栏里的 openui-lang 代码。 */
  code: string;
  /** 围栏还没闭合（模型还在写）。 */
  streaming: boolean;
}

/** 回答里 ```openui 围栏的渲染入口。 */
export const GenerativeUI = memo(function GenerativeUI({ code, streaming }: GenerativeUIProps) {
  const { onAsk } = useContext(GenerativeActionsContext);
  const dark = useIsDark();
  return (
    <div className="genui">
      <Boundary code={code}>
        <Suspense fallback={<LoadingInline>正在准备界面</LoadingInline>}>
          <GenerativeRenderer code={code} streaming={streaming} dark={dark} onAsk={onAsk} />
        </Suspense>
      </Boundary>
    </div>
  );
});
