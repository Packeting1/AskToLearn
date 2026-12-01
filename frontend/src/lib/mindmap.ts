export interface MindNode {
  text: string;
  children: MindNode[];
}

const BULLET = /^[-*•]\s+/;

/**
 * 缩进大纲 → 树。后端会严格校验，这里只求读得进来：tab 和全角空格各算一级，
 * 缩进跳级时挂到最近的上一级下面，空行忽略。要求唯一的根且至少有一个子节点，否则返回 undefined。
 */
export function parseOutline(outline: string): MindNode | undefined {
  let root: MindNode | undefined;
  const path: MindNode[] = [];
  for (const line of outline.split(/\r?\n/)) {
    const indent = /^[ \t\u3000]*/.exec(line)?.[0] ?? "";
    const text = line.slice(indent.length).replace(BULLET, "").trim();
    if (text === "") continue;
    const spaces = [...indent].reduce((sum, ch) => sum + (ch === " " ? 1 : 2), 0);
    const depth = Math.min(Math.floor(spaces / 2), path.length);
    const node: MindNode = { text, children: [] };
    if (depth === 0) {
      if (root) return undefined;
      root = node;
    } else {
      path[depth - 1].children.push(node);
    }
    path.length = depth;
    path.push(node);
  }
  return root && root.children.length > 0 ? root : undefined;
}
