import { ExpandOutlined } from "@ant-design/icons";
import { Button, Modal } from "antd";
import { memo, useEffect, useRef, useState } from "react";

import { useIsDark } from "../hooks/useDarkMode";
import {
  buildVisualDoc,
  clampVisualHeight,
  isRenderableVisual,
  readVisualMessage,
  themeMessage,
} from "../lib/visualDoc";
import "./VisualFrame.css";

/** 沙箱页没在这个时间内报“加载完成”，就当它没能加载（死循环、被浏览器拦下都算）。 */
const HEARTBEAT_MS = 3000;

type Status = "loading" | "ready" | "failed";

interface SandboxProps {
  html: string;
  title: string;
  height: number | string;
}

/**
 * 一个沙箱 iframe 加它的健康检查。srcdoc 只在挂载时按当时的主题拼一次；
 * 之后换主题走 postMessage 改 CSS 变量，不重建 iframe，图形里拖到一半的滑块、播到一半的动画都不丢。
 */
function Sandbox({ html, title, height }: SandboxProps) {
  const dark = useIsDark();
  const theme = dark ? "dark" : "light";
  const [doc] = useState(() => buildVisualDoc(html, theme));
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<Status>("loading");
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setStatus((now) => (now === "loading" ? "failed" : now)),
      HEARTBEAT_MS,
    );
    // 沙箱页的 origin 是 "null"，所有沙箱页都一样，没法靠 origin 区分；认窗口对象就够了。
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      const kind = readVisualMessage(event.data);
      if (kind === "ready") {
        window.clearTimeout(timer);
        setStatus((now) => (now === "loading" ? "ready" : now));
      } else if (kind === "error") {
        setStatus("failed");
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
    };
  }, [attempt]);

  useEffect(() => {
    // 目标 origin 只能写 "*"（不透明 origin 没有可指定的值）；发的只是配色。
    if (status === "ready") frameRef.current?.contentWindow?.postMessage(themeMessage(theme), "*");
  }, [theme, status]);

  if (status === "failed") {
    return (
      <div className="visual-failed" role="alert" style={{ height }}>
        <span>图形没能加载</span>
        <Button
          size="small"
          onClick={() => {
            setStatus("loading");
            setAttempt((n) => n + 1);
          }}
        >
          重试
        </Button>
      </div>
    );
  }

  return (
    <iframe
      key={attempt}
      ref={frameRef}
      className="visual-frame"
      title={title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={doc}
      style={{ height, colorScheme: theme }}
    />
  );
}

interface VisualFrameProps {
  title: string;
  html: string;
  /** 200 到 600，越界会夹紧。 */
  height: number;
}

/** 把模型用 show_visual 给出的 HTML 放进沙箱 iframe 里显示，附“放大”。 */
export const VisualFrame = memo(function VisualFrame({ title, html, height }: VisualFrameProps) {
  const [zoomed, setZoomed] = useState(false);
  const zoomRef = useRef<HTMLButtonElement | HTMLAnchorElement>(null);
  const valid = isRenderableVisual(html);

  return (
    <figure className="visual-card">
      <figcaption className="visual-head">
        <span className="visual-title" title={title}>
          {title}
        </span>
        {valid && (
          <Button
            ref={zoomRef}
            size="small"
            type="text"
            icon={<ExpandOutlined />}
            onClick={() => setZoomed(true)}
          >
            放大
          </Button>
        )}
      </figcaption>
      {valid ? (
        // key 是 html：内容变了要重建 iframe，主题变了不要。
        <Sandbox key={html} html={html} title={title} height={clampVisualHeight(height)} />
      ) : (
        <p className="visual-invalid">图形内容无效</p>
      )}
      {valid && (
        <Modal
          open={zoomed}
          title={title}
          footer={null}
          centered
          destroyOnHidden
          width="96vw"
          styles={{ container: { background: "var(--panel)" }, body: { padding: 0 } }}
          onCancel={() => setZoomed(false)}
          // 点按钮在 Safari 里不一定让按钮获得焦点，antd 自己的还原会落空。
          afterClose={() => zoomRef.current?.focus()}
        >
          <Sandbox key={html} html={html} title={title} height="80vh" />
        </Modal>
      )}
    </figure>
  );
});
