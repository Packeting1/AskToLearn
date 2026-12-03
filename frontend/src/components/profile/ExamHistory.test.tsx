// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Exam } from "../../lib/bankExam";
import { ExamHistory } from "./ExamHistory";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const exam: Exam = {
  id: "e1",
  title: "2024 数学二真题（模拟考）",
  subject: "math2",
  kind: "real",
  status: "graded",
  duration_min: 180,
  total_score: 150,
  score: 118,
  questions: 22,
  paper_ids: ["math2-2024"],
  blueprint: {},
  started_at: "2026-12-02T00:00:00+00:00",
  submitted_at: "2026-12-02T02:00:00+00:00",
  graded_at: "2026-12-02T02:10:00+00:00",
  created_at: "2026-12-02T00:00:00+00:00",
  remaining_seconds: 0,
  late: false,
};

const question = {
  id: "q1",
  paper_id: "math2-2024",
  section_id: "s1",
  subject: "math2",
  year: 2024,
  number: 1,
  kind: "choice",
  score: 5,
  stem: "第一题的题干",
  options: ["甲", "乙"],
  images: [],
  tags: [],
  topic: "考点",
  verify: "ok",
  retired: false,
};

let examsStatus: number;
let exams: unknown[];
let detailExam: Exam;
let calls: string[];
let host: HTMLElement;
let root: Root;

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const text = () => host.textContent ?? "";
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (element) => element.textContent?.replace(/\s/g, "") === label,
  );

function stubBackend() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/bank/exams/e1")) {
        return Response.json({
          exam: detailExam,
          sections: [
            {
              id: "s1",
              idx: 1,
              title: "一、选择",
              kind: "choice",
              score: 5,
              material: null,
              instructions: null,
              questions: [question],
            },
          ],
          answers: [],
        });
      }
      if (examsStatus !== 200) {
        return new Response(JSON.stringify({ detail: "没有" }), { status: examsStatus });
      }
      return Response.json({ exams });
    }),
  );
}

async function mount() {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  host = container;
  await act(async () => {
    root.render(
      <AntApp>
        <ExamHistory onClose={() => {}} onBack={() => {}} />
      </AntApp>,
    );
  });
  await flush();
}

beforeEach(() => {
  calls = [];
  examsStatus = 404;
  exams = [];
  detailExam = exam;
  stubBackend();
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  vi.unstubAllGlobals();
});

describe("试卷历史", () => {
  it("后端没有模拟考试接口时只说一句，不报错", async () => {
    await mount();
    expect(text()).toContain("这个后端还没有模拟考试接口");
  });

  it("读失败后可以重试，恢复后照常列出记录", async () => {
    examsStatus = 500;
    await mount();
    expect(text()).toContain("这个后端还没有模拟考试接口");

    examsStatus = 200;
    exams = [exam];
    act(() => button("重试")?.click());
    await flush();
    expect(text()).toContain("2024 数学二真题（模拟考）");
  });

  it("有接口但还没有记录时给空状态", async () => {
    examsStatus = 200;
    await mount();
    expect(text()).toContain("还没有模拟考试记录");
  });

  it("有记录时列标题、科目、日期、分数和状态", async () => {
    examsStatus = 200;
    exams = [exam];
    await mount();
    expect(text()).toContain("2024 数学二真题（模拟考）");
    expect(text()).toContain("数学二");
    expect(text()).toContain("118 / 150");
    expect(text()).toContain("已批改");
  });

  it("点一条记录直接打开成绩页或考场", async () => {
    examsStatus = 200;
    detailExam = { ...exam, status: "in_progress", score: null };
    exams = [detailExam];
    await mount();
    const row = host.querySelector<HTMLButtonElement>(".exam-history-row");
    await act(async () => row?.click());
    await flush();
    expect(calls.some((url) => url.includes("/bank/exams/e1"))).toBe(true);
    expect(text()).toContain("第一题的题干");
    expect(host.querySelector(".exam-clock")).not.toBeNull();
  });
});
