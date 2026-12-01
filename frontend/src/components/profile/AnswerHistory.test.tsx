// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AnswerRecord } from "../../lib/answers";
import type { LearningView } from "../../lib/learning";
import { AnswerHistory } from "./AnswerHistory";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const RECORD: AnswerRecord = {
  id: "t1",
  concept: "极限",
  correct: false,
  elapsed_ms: 45_000,
  at: "2026-12-01T10:00:00+00:00",
  question: "求极限 $\\lim_{x\\to0}\\frac{\\sin x}{x}$",
  options: ["0", "1", "不存在"],
  answer: 1,
  choice: 0,
  explanation: "重要极限",
};

const OLD: AnswerRecord = {
  ...RECORD,
  id: "t2",
  at: "2026-11-30T10:00:00+00:00",
  question: null,
  options: null,
  answer: null,
  choice: null,
};

const MORE: AnswerRecord = {
  ...RECORD,
  id: "t3",
  concept: "级数",
  at: "2026-11-29T10:00:00+00:00",
};

let answersStatus: number;
let calls: { method: string; path: string; query: URLSearchParams }[];
let roots: Root[];

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const text = () => document.body.textContent ?? "";
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (element) => element.textContent?.replace(/\s/g, "") === label,
  );

function stubBackend() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      calls.push({ method, path: url.pathname, query: url.searchParams });
      if (url.pathname === "/learning") {
        const learning: LearningView = {
          due: [],
          weak: [
            {
              name: "ji xian",
              display: "极限",
              attempts: 2,
              correct: 0,
              streak: 0,
              last_at: "",
              due_at: "",
              stability: 1,
              retrievability: 0.5,
            },
          ],
          recent: [
            {
              name: "ji shu",
              display: "级数",
              attempts: 1,
              correct: 1,
              streak: 1,
              last_at: "",
              due_at: "",
              stability: 1,
              retrievability: 0.9,
            },
          ],
          stats: { attempts: 3, correct: 1, concepts: 2 },
          profile: [],
          exam_days_left: null,
        };
        return Response.json(learning);
      }
      if (url.pathname === "/learning/answers") {
        if (answersStatus !== 200) {
          return new Response(JSON.stringify({ detail: "没有" }), { status: answersStatus });
        }
        if (url.searchParams.get("before")) return Response.json({ items: [MORE], total: 3 });
        return Response.json({ items: [RECORD, OLD], total: 3 });
      }
      return new Response(null, { status: 204 });
    }),
  );
}

async function mount() {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  const onAsk = vi.fn();
  act(() => {
    root.render(
      <AntApp>
        <AnswerHistory onClose={() => {}} onBack={() => {}} onAsk={onAsk} />
      </AntApp>,
    );
  });
  await flush();
  return { onAsk };
}

function answerCalls() {
  return calls.filter((call) => call.path === "/learning/answers");
}

function lastAnswerQuery() {
  return answerCalls().slice(-1)[0]?.query;
}

beforeEach(() => {
  roots = [];
  calls = [];
  answersStatus = 200;
  stubBackend();
});

afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()));
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("答题记录", () => {
  it("显示题干、所选、正确答案和用时；老数据没有题干时说明一句", async () => {
    await mount();
    expect(text()).toContain("求极限");
    expect(text()).toContain("A. 0");
    expect(text()).toContain("B. 1");
    expect(text()).toContain("正确答案");
    expect(text()).toContain("你选的");
    expect(text()).toContain("用时 45 秒");
    expect(text()).toContain("这道题的题干没有留下。");
    expect(text()).toContain("共 3 条");
  });

  it("按知识点和对错筛选都带进查询", async () => {
    await mount();
    const select = document.querySelector(".answer-concept-filter");
    act(() => void select?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    const option = [...document.querySelectorAll<HTMLElement>(".ant-select-item-option")].find(
      (item) => item.textContent === "极限",
    );
    act(() => option?.click());
    await flush();
    expect(lastAnswerQuery()?.get("concept")).toBe("极限");

    const wrong = [...document.querySelectorAll<HTMLElement>(".ant-segmented-item")].find(
      (item) => item.textContent === "答错",
    );
    act(() => wrong?.click());
    await flush();
    expect(lastAnswerQuery()?.get("correct")).toBe("false");
  });

  it("加载更多用上一页最早一条的时间当游标", async () => {
    await mount();
    act(() => button("加载更多")?.click());
    await flush();
    expect(lastAnswerQuery()?.get("before")).toBe(OLD.at);
    expect(text()).toContain("级数");
  });

  it("再做一遍不带答案，问问 AI 带上正确答案", async () => {
    const { onAsk } = await mount();
    act(() => button("再做一遍")?.click());
    act(() => button("问问AI")?.click());
    const [redo, explain] = onAsk.mock.calls.map((call) => String(call[0]));
    expect(redo).toContain("我想再做一遍");
    expect(redo).not.toContain("正确答案是");
    expect(explain).toContain("正确答案是 B. 1");
  });

  it("旧后端没有这个接口时给一句说明", async () => {
    answersStatus = 501;
    await mount();
    expect(text()).toContain("这个后端还没有答题记录接口");
  });
});
