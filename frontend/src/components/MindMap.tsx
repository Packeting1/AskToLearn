import { ExpandOutlined } from "@ant-design/icons";
import { Button, Modal } from "antd";
import { memo, useRef, useState } from "react";

import type { MindNode } from "../lib/mindmap";
import "./VisualFrame.css";
import "./MindMap.css";

function countAll(node: MindNode): number {
  return node.children.reduce((sum, child) => sum + 1 + countAll(child), 0);
}

function Branch({ node, level }: { node: MindNode; level: number }) {
  const [collapsed, setCollapsed] = useState(false);
  const foldable = node.children.length > 0;
  return (
    <div className="mm-branch">
      <button
        type="button"
        className={`mm-pill mm-level-${Math.min(level, 3)}`}
        aria-expanded={foldable ? !collapsed : undefined}
        onClick={() => foldable && setCollapsed((now) => !now)}
      >
        {node.text}
        {foldable && collapsed && <span className="mm-count">+{countAll(node)}</span>}
      </button>
      {foldable && !collapsed && (
        <div className="mm-kids">
          {node.children.map((child, index) => (
            <div className="mm-kid" key={index}>
              <Branch node={child} level={level + 1} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface MindMapProps {
  title: string;
  /** 没解析出来（大纲无效）时为 undefined。 */
  root?: MindNode;
}

/** 模型用 show_mindmap 给的大纲，画成根在左、向右展开的树；节点点一下折叠或展开。 */
export const MindMap = memo(function MindMap({ title, root }: MindMapProps) {
  const [zoomed, setZoomed] = useState(false);
  const zoomRef = useRef<HTMLButtonElement | HTMLAnchorElement>(null);

  return (
    <figure className="visual-card mm-card">
      <figcaption className="visual-head">
        <span className="visual-title" title={title}>
          {title}
        </span>
        {root && (
          <Button ref={zoomRef} size="small" type="text" icon={<ExpandOutlined />} onClick={() => setZoomed(true)}>
            放大
          </Button>
        )}
      </figcaption>
      {root ? (
        <div className="mm-scroll">
          <Branch node={root} level={0} />
        </div>
      ) : (
        <p className="visual-invalid">导图内容无效</p>
      )}
      {root && (
        <Modal
          open={zoomed}
          title={title}
          footer={null}
          centered
          destroyOnHidden
          width="96vw"
          styles={{ container: { background: "var(--panel)" }, body: { padding: 0 } }}
          onCancel={() => setZoomed(false)}
          afterClose={() => zoomRef.current?.focus()}
        >
          <div className="mm-scroll mm-zoomed">
            <Branch node={root} level={0} />
          </div>
        </Modal>
      )}
    </figure>
  );
});
