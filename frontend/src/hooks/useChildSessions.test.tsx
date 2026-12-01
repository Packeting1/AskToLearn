// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import type { ConversationSummary } from "../lib/history";
import { useChildSessions } from "./useChildSessions";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const summary = (id: string): ConversationSummary => ({ id, title: id, updatedAt: 0 });

type Hook = ReturnType<typeof useChildSessions>;
let latest: Hook;
const containers: HTMLElement[] = [];

afterEach(() => {
  document.body.replaceChildren();
  containers.length = 0;
});

function render(parentId: string, load: (id: string) => Promise<ConversationSummary[]>) {
  function Probe() {
    latest = useChildSessions(parentId, load);
    return null;
  }
  return <Probe />;
}

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

describe("useChildSessions", () => {
  it("切会话后，上一个会话慢到的重读结果不会盖掉新会话的子会话", async () => {
    const slow: { hold: boolean; resolve?: (items: ConversationSummary[]) => void } = { hold: false };
    const load = (id: string) =>
      slow.hold && id === "a"
        ? new Promise<ConversationSummary[]>((resolve) => (slow.resolve = resolve))
        : Promise.resolve([summary(`${id}-child`)]);

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    act(() => root.render(render("a", load)));
    await flush();
    expect(latest.items.map((item) => item.id)).toEqual(["a-child"]);

    slow.hold = true;
    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = latest.refresh("a");
    });
    act(() => root.render(render("b", load)));
    await flush();
    expect(latest.items.map((item) => item.id)).toEqual(["b-child"]);

    slow.hold = false;
    await act(async () => {
      slow.resolve?.([summary("a-late")]);
      await pending;
    });
    expect(latest.items.map((item) => item.id)).toEqual(["b-child"]);
  });

  it("当前会话保存后的重读会更新列表", async () => {
    let items = [summary("c1")];
    const load = () => Promise.resolve(items);
    const container = document.createElement("div");
    document.body.append(container);
    act(() => createRoot(container).render(render("a", load)));
    await flush();

    items = [summary("c1"), summary("c2")];
    await act(() => latest.refresh("a"));
    expect(latest.items.map((item) => item.id)).toEqual(["c1", "c2"]);
  });
});
