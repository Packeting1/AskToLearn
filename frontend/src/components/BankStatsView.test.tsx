// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BankStatsView } from "./BankStatsView";
import { bankCache } from "../lib/bankCache";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const empty = { key: "合计", questions: 0, score: 0, choice: 0, text: 0 };

function stats(by: string, overrides: Record<string, unknown> = {}) {
  return {
    subject: "politics",
    by,
    total: { ...empty, questions: 48 },
    groups: [],
    answers: [],
    coverage: [{ subject: "politics", years: [2020], questions: 48 }],
    ...overrides,
  };
}

let requests: string[] = [];

function serve(
  byYearGroups: unknown[] = [{ key: "2020", questions: 48, score: 100, choice: 45, text: 3 }],
  sample?: { papers: number; questions: number },
) {
  requests = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const url = String(input);
    requests.push(url);
    if (url.includes("/bank/questions")) {
      return Promise.resolve(new Response(JSON.stringify({ questions: [], total: 0 })));
    }
    const by = new URL(url, "http://x").searchParams.get("by") ?? "year";
    const body =
      by === "year"
        ? stats(by, { groups: byYearGroups, ...(sample ? { sample } : {}) })
        : by === "answer"
          ? stats(by, { groups: [{ key: "C", questions: 20, score: 40, choice: 20, text: 0 }] })
          : stats(by, { groups: [{ key: "reading", questions: 20, score: 40, choice: 20, text: 0 }] });
    return Promise.resolve(new Response(JSON.stringify(body)));
  });
}

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  // 统计走进程内缓存：每个用例从干净的一份开始，否则会读到上一个桩的数据。
  bankCache.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render() {
  act(() => root.render(<BankStatsView />));
  await act(async () => {});
}

describe("BankStatsView", () => {
  it("写清样本口径；只有一份卷子时提示样本不足", async () => {
    serve();
    await render();
    expect(host.textContent).toContain("2020，1 套卷、48 题");
    expect(host.textContent).toContain("样本不足");
    expect(host.textContent).toContain("不能当规律");
  });

  it("选项分布只描述数量，不写哪种更容易对", async () => {
    serve(
      [
        { key: "2020", questions: 48, score: 100, choice: 45, text: 3 },
        { key: "2021", questions: 48, score: 100, choice: 45, text: 3 },
      ],
      { papers: 2, questions: 96 },
    );
    await render();
    expect(host.textContent).not.toContain("样本不足");
    expect(host.textContent).toContain("选择题答案分布");
    expect(host.textContent).toContain("20 题 · 100%");
    expect(host.textContent).toContain("猜不出下次考什么");
  });

  it("接口失败时给一句人话", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("{}", { status: 404 })));
    await render();
    expect(host.textContent).toContain("规律读不出来");
  });

  it("切回已经看过的科目时命中缓存，不重新算一遍", async () => {
    serve();
    await render();
    const counts = () =>
      requests.filter((url) => url.includes("/bank/stats?subject=politics&by=year")).length;
    expect(counts()).toBe(1);

    const label = document.querySelector<HTMLElement>('.ant-segmented-item-label[title="408"]');
    act(() => label?.parentElement?.querySelector<HTMLInputElement>("input")?.click());
    await act(async () => {});
    expect(requests.some((url) => url.includes("/bank/stats?subject=cs408&by=year"))).toBe(true);

    const back = document.querySelector<HTMLElement>('.ant-segmented-item-label[title="政治"]');
    act(() => back?.parentElement?.querySelector<HTMLInputElement>("input")?.click());
    await act(async () => {});

    expect(counts()).toBe(1);
    expect(host.textContent).toContain("2020，1 套卷、48 题");
  });
});
