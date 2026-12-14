// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type SurveySection, type SurveyView } from "../../lib/survey";
import { SurveyFlow } from "./SurveyFlow";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const BASICS: SurveySection = {
  id: "basics",
  title: "基本情况",
  kind: "basics",
  subject: null,
  source: "static",
  questions: [
    {
      id: "basics-goal",
      text: "你想考哪所学校、什么专业？",
      kind: "text",
      hint: "写个大概就行",
    },
    {
      id: "basics-subjects",
      text: "你报考哪些科目？",
      kind: "multi",
      options: ["数学二", "英语二", "政治", "408（计算机学科专业基础）"],
    },
    { id: "basics-exam-date", text: "初试日期", kind: "date" },
    {
      id: "basics-stage",
      text: "你现在在哪个阶段？",
      kind: "single",
      options: ["刚开始", "基础复习"],
    },
  ],
};

const MATH: SurveySection = {
  id: "math2",
  title: "数学二各章掌握程度",
  kind: "subject",
  subject: "数学二",
  source: "static",
  questions: [
    { id: "math2-极限", text: "「极限」你掌握到什么程度？", kind: "scale", topic: "极限" },
  ],
};

const CS408: SurveySection = {
  id: "cs408",
  title: "408 各章掌握程度",
  kind: "subject",
  subject: "408",
  source: "static",
  questions: [{ id: "cs408-组成原理", text: "「组成原理」你掌握到什么程度？", kind: "scale", topic: "组成原理" }],
};

let survey: SurveyView;
let surveyStatus: number;
let calls: { method: string; url: string; body?: unknown }[];
let roots: Root[];

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const wait = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
const text = () => document.body.textContent ?? "";
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (element) => element.textContent?.replace(/\s/g, "") === label,
  );
const chip = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".survey-chip")].find((element) =>
    element.textContent?.includes(label),
  );
const option = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".survey-option")].find(
    (element) => element.textContent?.replace(/\s/g, "") === label,
  );
const byLabel = (label: string) =>
  document.querySelector<HTMLElement>(`[aria-label="${label}"]`);

function stubBackend() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input)).pathname;
      const method = init?.method ?? "GET";
      const body =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as Record<string, never>)
          : undefined;
      calls.push({ method, url, body });
      if (url === "/survey" && method === "GET") {
        return surveyStatus === 200
          ? Response.json(survey)
          : new Response(JSON.stringify({ detail: "没开" }), { status: surveyStatus });
      }
      if (url === "/survey/answers") {
        const answers = { ...survey.answers };
        for (const [qid, value] of Object.entries(
          (body as unknown as { answers: Record<string, unknown> }).answers,
        )) {
          if (value === null) delete answers[qid];
          else answers[qid] = value;
        }
        survey = { ...survey, status: "partial", answers };
        return Response.json(survey);
      }
      if (url === "/survey/sections") {
        const subject = (body as unknown as { subject: string }).subject;
        const section = subject === "408" ? CS408 : { ...MATH, subject };
        survey = {
          ...survey,
          sections: [...survey.sections.filter((item) => item.subject !== subject), section],
        };
        return Response.json({ section });
      }
      if (url.startsWith("/survey/sections/")) {
        const id = url.split("/").pop();
        survey = { ...survey, sections: survey.sections.filter((item) => item.id !== id) };
        return new Response(null, { status: 204 });
      }
      if (url === "/survey" && method === "DELETE") {
        survey = { ...survey, status: "none", answers: {}, sections: [BASICS] };
        return new Response(null, { status: 204 });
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
  const onClose = vi.fn();
  const onAskAI = vi.fn();
  act(() => {
    root.render(
      <AntApp>
        <SurveyFlow onClose={onClose} onAskAI={onAskAI} />
      </AntApp>,
    );
  });
  await flush();
  return { onClose, onAskAI };
}

function typeInto(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  act(() => {
    const setter =
      element instanceof HTMLTextAreaElement
        ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set
        : Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  roots = [];
  calls = [];
  surveyStatus = 200;
  survey = { status: "none", updated_at: null, sections: [BASICS], answers: {} };
  stubBackend();
});

afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()));
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("首次问卷", () => {
  it("先填基本情况，改动防抖后才写回，进度跟着变", async () => {
    await mount();
    expect(text()).toContain("你想考哪所学校、什么专业？");
    expect(text()).toContain("已填 0 / 4 题");

    const goal = byLabel("你想考哪所学校、什么专业？") as HTMLTextAreaElement;
    typeInto(goal, "清华 计算机");
    expect(text()).toContain("已填 1 / 4 题");
    // 还没到防抖时间，不发请求。
    expect(calls.some((call) => call.method === "PUT")).toBe(false);

    await wait(900);
    const put = calls.find((call) => call.method === "PUT" && call.url === "/survey/answers");
    expect(put?.body).toEqual({ answers: { "basics-goal": "清华 计算机" } });
  });

  it("单选再点一次取消，日期按 YYYY-MM-DD 发出去", async () => {
    await mount();
    act(() => option("基础复习")?.click());
    act(() => option("基础复习")?.click());
    const date = byLabel("初试日期") as HTMLInputElement;
    act(() => date.click());
    await flush();
    const cell = document.querySelector<HTMLElement>(".ant-picker-cell-in-view[title]")!;
    const selected = cell.title;
    expect(selected).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    act(() => cell.click());
    await wait(900);

    const puts = calls.filter((call) => call.method === "PUT");
    expect(puts.some((call) => JSON.stringify(call.body).includes('"basics-stage":null'))).toBe(
      true,
    );
    expect(puts.some((call) => JSON.stringify(call.body).includes(selected))).toBe(true);
  });

  it("下一步按报考科目出卡片，AI 细化后显示题目", async () => {
    await mount();
    act(() => option("408（计算机学科专业基础）")?.click());
    act(() => button("下一步：各科自评")?.click());

    expect(text()).toContain("408");
    expect(text()).toContain("基础数学");
    act(() => button("AI帮我细化")?.click());
    await flush();

    expect(
      calls.find((call) => call.url === "/survey/sections" && call.method === "POST")?.body,
    ).toEqual({ subject: "408", regenerate: false });
    expect(text()).toContain("「组成原理」你掌握到什么程度？");
  });

  it("已生成的科目可以重新生成，也有跳过整科", async () => {
    survey = { ...survey, sections: [BASICS, MATH] };
    await mount();
    act(() => button("下一步：各科自评")?.click());
    await flush();
    expect(text()).toContain("「极限」你掌握到什么程度？");

    act(() => chip("熟练")?.click());
    act(() => button("重新生成")?.click());
    await flush();
    expect(
      calls.filter((call) => call.url === "/survey/sections" && call.method === "POST")[0]?.body,
    ).toEqual({ subject: "数学二", regenerate: true });

    act(() => button("跳过这一科")?.click());
    await flush();
    expect(calls).toContainEqual({
      method: "DELETE",
      url: "/survey/sections/math2",
      body: undefined,
    });
    expect(text()).not.toContain("「极限」你掌握到什么程度？");
  });

  it("上一步回到基本情况，答案还在", async () => {
    await mount();
    act(() => option("基础复习")?.click());
    act(() => button("下一步：各科自评")?.click());
    expect(text()).toContain("基础数学");

    act(() => button("上一步")?.click());
    expect(text()).toContain("你想考哪所学校、什么专业？");
    expect(option("基础复习")?.getAttribute("aria-checked")).toBe("true");
    await wait(900);
  });

  it("完成先进完成页，再点按钮让 AI 重新分析", async () => {
    const { onClose, onAskAI } = await mount();
    act(() => button("下一步：各科自评")?.click());
    act(() => button("完成")?.click());
    await flush();
    expect(text()).toContain("问卷填好了");

    act(() => button("让AI根据这些重新分析我的情况")?.click());
    expect(onAskAI).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("以后再说直接关掉，不发清空请求", async () => {
    const { onClose } = await mount();
    // 关闭前会先把防抖里的答案写完，所以 onClose 是异步的。
    await act(async () => {
      byLabel("以后再说")?.click();
      await flush();
    });
    await flush();
    expect(onClose).toHaveBeenCalled();
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
  });

  it("重新作答清空答案后回到第一步", async () => {
    survey = { ...survey, status: "partial", answers: { "basics-goal": "清华" } };
    await mount();
    act(() => button("重新作答")?.click());
    await flush();
    await act(async () => {
      document.querySelector<HTMLButtonElement>(".ant-modal-confirm-btns .ant-btn-primary")?.click();
    });
    await flush();

    expect(calls).toContainEqual({ method: "DELETE", url: "/survey", body: undefined });
    expect(text()).toContain("已填 0 / 4 题");
  });

  it("旧后端没有问卷接口时给一句说明", async () => {
    surveyStatus = 501;
    await mount();
    expect(text()).toContain("读不到问卷");
  });
});
