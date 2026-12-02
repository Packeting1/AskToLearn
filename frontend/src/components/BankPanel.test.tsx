// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BankPanel } from "./BankPanel";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

/** 桩后端：只回试卷列表和考点词表，两科给不同形状（政治平铺、408 按章）。 */
function serve() {
  const calls: string[] = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const subject = new URL(url, "http://x").searchParams.get("subject");
    if (url.includes("/bank/topics")) {
      const body =
        subject === "cs408"
          ? { chapters: [{ chapter: "线性表", topics: [{ topic: "链表", questions: 3 }] }] }
          : { chapters: [{ chapter: "", topics: [{ topic: "运动与静止", questions: 1 }] }] };
      return Promise.resolve(new Response(JSON.stringify(body)));
    }
    return Promise.resolve(new Response(JSON.stringify({ papers: [] })));
  });
  return calls;
}

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function render() {
  act(() =>
    root.render(<BankPanel open onClose={() => {}} onAsk={() => {}} />),
  );
  // 抽屉是异步挂载的（rc-drawer 的动画和 portal），多等一帧才拿得到里面控件。
  await act(async () => {});
  await act(async () => {});
}

describe("BankPanel 的考点筛选", () => {
  it("打开时按当前科目取考点词表，而不是统计里的全部标签", async () => {
    const calls = serve();
    await render();

    expect(calls.some((url) => url.includes("/bank/topics?subject=politics"))).toBe(true);
    expect(calls.some((url) => url.includes("/bank/stats"))).toBe(false);
  });

  it("换科目就换一份词表", async () => {
    const calls = serve();
    await render();

    const label = document.querySelector<HTMLElement>('.ant-segmented-item-label[title="408"]');
    const radio = label?.parentElement?.querySelector<HTMLInputElement>("input");
    expect(radio).not.toBeNull();
    act(() => radio?.click());
    await act(async () => {});

    expect(calls.some((url) => url.includes("/bank/topics?subject=cs408"))).toBe(true);
    // 上一科的考点不能留在下拉里（分组和选项内容由 topicGroups 的单元测试覆盖）。
    const picked = document.querySelector(".bank-filter-row .ant-select-selection-item");
    expect(picked).toBeNull();
  });
});
