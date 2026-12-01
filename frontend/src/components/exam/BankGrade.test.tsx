// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BankQuestion } from "../../lib/bank";
import { BankGrade } from "./BankGrade";

vi.mock("../../hooks/useBankAssets", () => ({ useBankAsset: () => "blob:answer" }));
vi.mock("../../lib/images", () => ({
  prepareImage: vi.fn(async () => ({
    type: "file",
    mediaType: "image/jpeg",
    filename: "答案.jpg",
    url: "data:image/jpeg;base64,QQ==",
  })),
}));

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const question: BankQuestion = {
  id: "politics-2024-34",
  paper_id: "politics-2024",
  section_id: "s",
  subject: "politics",
  year: 2024,
  number: 34,
  kind: "analysis",
  score: 10,
  stem: "结合材料，说明为什么……",
  options: [],
  images: [],
  tags: [],
  topic: "矛盾论",
  verify: "ok",
  retired: false,
};

const graded = {
  attempt_id: "a1",
  question_id: question.id,
  score: 6.5,
  max_score: 10,
  correct: true,
  evidence: "direct",
  concept: "矛盾论",
  steps: [
    { title: "写出矛盾的普遍性", score: 3, max: 3, verdict: "hit", comment: "写到了" },
    { title: "结合材料", score: 2, max: 4, verdict: "partial", comment: "只抄了材料" },
    { title: "结论", score: 0, max: 3, verdict: "miss", comment: "" },
  ],
  comments: [
    { text: "这里没点原理", x: 0.1, y: 0.2, w: 0.3, h: 0.1 },
    { text: "整段建议" },
  ],
  errors: [{ type: "concept", evidence: "把同一性写成了特殊性" }],
  summary: "命中 2 个采分点，最该补结合材料。",
  rubric: { steps: [{ title: "a", max: 3, criteria: "b" }], total: 10 },
  answer: { text: "参考答案原文" },
  explanation: null,
  solution: null,
  image_path: "answers/a1.jpg",
};

let bodies: Record<string, unknown>[] = [];
let response: unknown = graded;
let host: HTMLElement;
let root: Root;

function json(body: unknown) {
  return new Response(JSON.stringify(body));
}

beforeEach(() => {
  bodies = [];
  response = graded;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes("/bank/grade")) {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Promise.resolve(json(response));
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
  vi.clearAllMocks();
});

const button = (label: string) =>
  [...host.querySelectorAll("button")].find((item) => item.textContent?.replace(/\s+/g, "") === label);

async function render(props: Partial<Parameters<typeof BankGrade>[0]> = {}) {
  await act(async () => {
    root.render(
      <BankGrade question={question} text="我的答案" viewedAnswer={false} onAsk={vi.fn()} {...props} />,
    );
  });
}

describe("AI 批改", () => {
  it("文字作答提交后显示分数、采分点、第一处错误、总结和批注", async () => {
    await render();
    await act(async () => button("AI批改")?.click());
    expect(bodies[0]).toMatchObject({
      question_id: question.id,
      text: "我的答案",
      viewed_answer: false,
      mode: "practice",
    });
    const text = host.textContent ?? "";
    expect(text).toContain("6.5");
    expect(text).toContain("/ 10 分");
    expect(text).toContain("写出矛盾的普遍性");
    expect(text).toContain("3 / 3");
    expect(text).toContain("部分命中");
    expect(text).toContain("第一处错误");
    expect(text).toContain("把同一性写成了特殊性");
    expect(text).toContain("命中 2 个采分点");
    expect(text).toContain("参考答案原文");
    const box = host.querySelector<HTMLButtonElement>('[aria-label="批注：这里没点原理"]');
    expect(box?.style.left).toBe("10%");
    expect(box?.style.top).toBe("20%");
    expect(text).toContain("整段建议");
  });

  it("先看了参考答案时标注不计入掌握度", async () => {
    await render({ viewedAnswer: true });
    expect(host.textContent).toContain("已看参考答案，不计入掌握度");
    await act(async () => button("AI批改")?.click());
    expect(bodies[0].viewed_answer).toBe(true);
  });

  it("文字为空时不能批改；上传图片后可以只交图片", async () => {
    await render({ text: "" });
    expect(button("AI批改")?.disabled).toBe(true);
    const input = host.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    const file = new File(["x"], "answer.png", { type: "image/png" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await act(async () => {
      input?.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(host.querySelector('img[alt="我的答案图片"]')).not.toBeNull();
    await act(async () => button("AI批改")?.click());
    expect(bodies[0]).toMatchObject({ image: "data:image/jpeg;base64,QQ==" });
    expect(bodies[0].text).toBeUndefined();
  });

  it("问问 AI 带上题干、作答和批改结果", async () => {
    const onAsk = vi.fn();
    await render({ onAsk });
    await act(async () => button("AI批改")?.click());
    await act(async () => button("问问AI")?.click());
    const prompt = onAsk.mock.calls[0][0] as string;
    expect(prompt).toContain(question.stem);
    expect(prompt).toContain("我的答案");
    expect(prompt).toContain("写出矛盾的普遍性");
  });

  it("再试一次清空结果和图片，并通知父组件把参考答案收掉", async () => {
    const onRetry = vi.fn();
    await render({ onRetry });
    await act(async () => button("AI批改")?.click());
    expect(host.textContent).toContain("6.5");
    await act(async () => button("再试一次")?.click());
    expect(onRetry).toHaveBeenCalledOnce();
    expect(host.textContent).not.toContain("6.5");
  });

  it("批改失败时把后端的话显示出来", async () => {
    response = { detail: "批改超时了，请稍后再试" };
    vi.stubGlobal("fetch", (input: RequestInfo | URL) =>
      Promise.resolve(
        String(input).includes("/bank/grade")
          ? new Response(JSON.stringify({ detail: "批改超时了，请稍后再试" }), { status: 503 })
          : json({}),
      ),
    );
    await render();
    await act(async () => button("AI批改")?.click());
    expect(host.textContent).toContain("批改超时了，请稍后再试");
  });
});
