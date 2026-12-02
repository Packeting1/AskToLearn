// @vitest-environment happy-dom
import type { UIMessage } from "ai";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FetchLike } from "../lib/backend";
import { useSuggestions } from "./useSuggestions";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const answered: UIMessage[] = [
  { id: "u1", role: "user", parts: [{ type: "text", text: "极限怎么求？" }] },
  { id: "a1", role: "assistant", parts: [{ type: "text", text: "先看能不能直接代入。" }] },
];

let host: HTMLElement;
let root: Root;

function Probe(props: {
  enabled?: boolean;
  status?: string;
  messages?: UIMessage[];
  request: FetchLike;
}) {
  const { items, dismiss } = useSuggestions({
    enabled: props.enabled ?? true,
    conversationId: "c1",
    messages: props.messages ?? answered,
    status: props.status ?? "ready",
    request: props.request,
  });
  return (
    <div>
      <span data-testid="items">{items.join("|")}</span>
      <button type="button" onClick={dismiss}>
        收起
      </button>
    </div>
  );
}

const flush = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

/** 真实流程是「先空会话，回答完了才出现」；直接带着旧回答挂载会被当成历史。 */
async function renderThenAnswer(request: FetchLike, status = "ready") {
  await act(async () => root.render(<Probe request={request} messages={[]} />));
  await act(async () => root.render(<Probe request={request} status={status} />));
  await flush();
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("useSuggestions", () => {
  it("回答结束后问一次，把建议挂在这条回答上", async () => {
    const request = vi.fn(async () => Response.json({ questions: ["换个讲法", "举个例子"] }));

    await renderThenAnswer(request);

    expect(request).toHaveBeenCalledOnce();
    const [path, init] = request.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe("/suggest");
    expect(JSON.parse(String(init.body))).toMatchObject({ conversation_id: "c1" });
    expect(host.textContent).toContain("换个讲法|举个例子");
  });

  it("打开历史会话时不为最后那条旧回答发请求", async () => {
    const request = vi.fn(async () => Response.json({ questions: ["x"] }));

    await act(async () => root.render(<Probe request={request} />));
    await flush();

    expect(request).not.toHaveBeenCalled();
  });

  it("生成中、禁用或最后是用户消息时不问", async () => {
    const request = vi.fn(async () => Response.json({ questions: ["x"] }));

    await act(async () => root.render(<Probe request={request} status="streaming" />));
    await act(async () => root.render(<Probe request={request} enabled={false} />));
    await act(async () =>
      root.render(
        <Probe
          request={request}
          messages={[
            ...answered,
            { id: "u2", role: "user", parts: [{ type: "text", text: "再问" }] },
          ]}
        />,
      ),
    );
    await flush();

    expect(request).not.toHaveBeenCalled();
  });

  it("只问一次：重渲染不重复请求，点收起后不再冒出来", async () => {
    const request = vi.fn(async () => Response.json({ questions: ["换个讲法"] }));

    await renderThenAnswer(request);
    await act(async () => root.render(<Probe request={request} />));
    await flush();
    expect(request).toHaveBeenCalledOnce();

    await act(async () => {
      host.querySelector("button")?.click();
    });
    expect(host.textContent).not.toContain("换个讲法");
    await act(async () => root.render(<Probe request={request} />));
    await flush();
    expect(request).toHaveBeenCalledOnce();
  });

  it("请求失败就什么都不显示，也不抛错", async () => {
    const request = vi.fn(async () => {
      throw new Error("503");
    });

    await renderThenAnswer(request);

    expect(host.textContent).toBe("收起");
  });
});
