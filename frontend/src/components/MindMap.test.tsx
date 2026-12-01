// @vitest-environment happy-dom
import { ConfigProvider } from "antd";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { parseOutline } from "../lib/mindmap";
import { MindMap } from "./MindMap";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

let host: HTMLElement;
let root: Root;

const tree = parseOutline("极限\n  定义\n    ε-δ\n  性质");

function render(props: Partial<Parameters<typeof MindMap>[0]> = {}) {
  act(() =>
    root.render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <MindMap title="极限" root={tree} {...props} />
      </ConfigProvider>,
    ),
  );
}

const pill = (label: string) =>
  [...document.querySelectorAll<HTMLElement>(".mm-pill")].find((p) => p.textContent?.startsWith(label));
const click = (element: Element | undefined) =>
  act(() => void element?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
const labels = () => [...host.querySelectorAll(".mm-pill")].map((p) => p.textContent);

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
});

describe("MindMap", () => {
  it("默认全部展开", () => {
    render();
    expect(labels()).toEqual(["极限", "定义", "ε-δ", "性质"]);
  });

  it("点有子节点的节点折叠，显示被藏起的个数，再点展开；叶子点了没反应", () => {
    render();
    click(pill("定义"));
    expect(labels()).toEqual(["极限", "定义+1", "性质"]);
    expect(pill("定义")?.getAttribute("aria-expanded")).toBe("false");

    click(pill("定义"));
    expect(labels()).toEqual(["极限", "定义", "ε-δ", "性质"]);

    click(pill("性质"));
    expect(labels()).toHaveLength(4);
    expect(pill("性质")?.hasAttribute("aria-expanded")).toBe(false);
  });

  it("大纲无效时显示提示，没有放大按钮", () => {
    render({ root: undefined });
    expect(host.textContent).toContain("导图内容无效");
    expect(host.querySelector("button")).toBeNull();
  });

  it("放大：弹窗里再放一份，折叠互不影响", () => {
    render();
    click([...host.querySelectorAll("button")].find((b) => b.textContent?.replace(/\s/g, "") === "放大"));
    expect(document.querySelectorAll(".mm-zoomed .mm-pill")).toHaveLength(4);

    click(document.querySelector<HTMLElement>(".mm-zoomed .mm-level-1") ?? undefined);
    expect(document.querySelectorAll(".mm-zoomed .mm-pill")).toHaveLength(3);
    expect(host.querySelectorAll(".mm-pill")).toHaveLength(4);
  });
});
