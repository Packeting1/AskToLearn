// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BankExamPanel } from "./BankExamPanel";
import { bankCache } from "../lib/bankCache";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const paper = { id: "politics-2024", subject: "politics", year: 2024, title: "2024 政治真题", score_total: 100, duration_min: 180, questions: 38 };

const exam = {
  id: "e1",
  title: "2024 政治真题（模拟考）",
  subject: "politics",
  kind: "real",
  status: "graded",
  duration_min: 180,
  total_score: 100,
  score: 88,
  questions: 38,
  paper_ids: ["politics-2024"],
  blueprint: {},
  started_at: "2026-12-02T00:00:00+00:00",
  submitted_at: "2026-12-02T02:00:00+00:00",
  graded_at: "2026-12-02T02:10:00+00:00",
  created_at: "2026-12-02T00:00:00+00:00",
  remaining_seconds: 0,
  late: false,
};

const unfinished = { ...exam, id: "e2", status: "in_progress", score: null, remaining_seconds: 3600 };

const question = {
  id: "q1",
  paper_id: "politics-2024",
  section_id: "s1",
  subject: "politics",
  year: 2024,
  number: 1,
  kind: "single",
  score: 1,
  stem: "第一题的题干",
  options: ["甲", "乙"],
  images: [],
  tags: [],
  topic: "考点",
  verify: "ok",
  retired: false,
};

let calls: string[] = [];
let host: HTMLElement;
let root: Root;

function json(body: unknown) {
  return Response.json(body);
}

beforeEach(() => {
  calls = [];
  bankCache.clear();
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("/bank/papers")) return Promise.resolve(json({ papers: [paper] }));
    if (url.endsWith("/bank/exams")) return Promise.resolve(json({ exams: [exam, unfinished] }));
    if (url.includes("/bank/exams/e2")) {
      return Promise.resolve(
        json({
          exam: unfinished,
          sections: [
            {
              id: "s1",
              idx: 1,
              title: "一、单选",
              kind: "single",
              score: 1,
              material: null,
              instructions: null,
              questions: [question],
            },
          ],
          answers: [],
        }),
      );
    }
    return Promise.resolve(json({}));
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((item) => item.textContent?.replace(/\s+/g, "") === label);
const segment = (label: string) =>
  [...host.querySelectorAll<HTMLElement>(".ant-segmented-item")].find(
    (item) => item.textContent?.trim() === label,
  );

async function render() {
  await act(async () => {
    root.render(
      <AntApp>
        <BankExamPanel />
      </AntApp>,
    );
  });
  await flush();
}

describe("模拟考页签", () => {
  it("列出历史：标题、状态和分数", async () => {
    await render();
    const text = host.textContent ?? "";
    expect(text).toContain("2024 政治真题（模拟考）");
    expect(text).toContain("已批改");
    expect(text).toContain("88 / 100");
    expect(text).toContain("未交卷");
  });

  it("整卷没选题时提示先选一份整卷", async () => {
    await render();
    await act(async () => button("开始考试")?.click());
    expect(host.textContent).toContain("先选一份整卷");
  });

  it("切到仿真卷时说明组卷口径和时长", async () => {
    await render();
    await act(async () => segment("仿真卷")?.click());
    expect(host.textContent).toContain("最近一年卷面结构");
    expect(host.textContent).toContain("180 分钟");
  });

  it("点历史里的未交卷记录直接进考场", async () => {
    await render();
    await act(async () => button("继续考")?.click());
    await flush();
    expect(calls.some((url) => url.includes("/bank/exams/e2"))).toBe(true);
    // 考场浮层 portal 到 body 上，不放在抽屉的 DOM 里。
    expect(document.body.textContent).toContain("第一题的题干");
    expect(document.querySelector(".exam-clock")).not.toBeNull();
  });
});
