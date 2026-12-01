// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ExamHistory } from "./ExamHistory";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

let examsStatus: number;
let exams: unknown[];
let roots: Root[];

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const text = () => document.body.textContent ?? "";

function stubBackend() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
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
  const root = createRoot(container);
  roots.push(root);
  act(() => {
    root.render(
      <AntApp>
        <ExamHistory onClose={() => {}} onBack={() => {}} />
      </AntApp>,
    );
  });
  await flush();
}

beforeEach(() => {
  roots = [];
  examsStatus = 404;
  exams = [];
  stubBackend();
});

afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()));
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("试卷历史", () => {
  it("模拟考试还没上线时只说一句，不报错", async () => {
    await mount();
    expect(text()).toContain("模拟考试上线后可看");
  });

  it("有接口但还没有记录时给空状态", async () => {
    examsStatus = 200;
    await mount();
    expect(text()).toContain("还没有模拟考试记录");
  });

  it("有记录时列科目、分数和状态", async () => {
    examsStatus = 200;
    exams = [
      { id: "e1", subject: "数学二", status: "已交卷", score: 118, total: 150 },
      { id: "broken" },
    ];
    await mount();
    expect(text()).toContain("数学二");
    expect(text()).toContain("118 / 150");
    expect(text()).toContain("已交卷");
  });
});
