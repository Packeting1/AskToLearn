import { describe, expect, it } from "vitest";

import { actionOf } from "./actions";

function event(over: Partial<Parameters<typeof actionOf>[0]>): Parameters<typeof actionOf>[0] {
  return { type: "continue_conversation", params: {}, humanFriendlyMessage: "", ...over };
}

describe("actionOf", () => {
  it("@ToAssistant 变成学生的下一条提问", () => {
    expect(actionOf(event({ humanFriendlyMessage: "  再举个例子 " }))).toEqual({
      kind: "ask",
      text: "再举个例子",
    });
  });

  it("没有文字的按钮不发消息", () => {
    expect(actionOf(event({ humanFriendlyMessage: "  " }))).toBeUndefined();
  });

  it("在表单里时把填的值带上，没填的略过", () => {
    const text = actionOf(
      event({
        humanFriendlyMessage: "帮我看看",
        formName: "f",
        formState: {
          f: {
            n: { value: 5, componentType: "Input" },
            pick: { value: ["a", "b"], componentType: "Chips" },
            note: { value: "", componentType: "TextArea" },
          },
          $other: 1,
        },
      }),
    );

    expect(text).toEqual({ kind: "ask", text: "帮我看看\n（n=5，pick=a、b）" });
  });

  it("表单外不带状态：滑块的 $变量不属于学生的话", () => {
    expect(
      actionOf(event({ humanFriendlyMessage: "继续", formState: { $a: [2] } })),
    ).toEqual({ kind: "ask", text: "继续" });
  });

  it("带的值太长就截断", () => {
    const result = actionOf(
      event({
        humanFriendlyMessage: "x",
        formName: "f",
        formState: { f: { n: { value: "长".repeat(2000) } } },
      }),
    );
    expect(result?.kind === "ask" && result.text.length).toBeLessThan(500);
  });

  it("只打开 https 链接", () => {
    const open = (url: unknown) => actionOf(event({ type: "open_url", params: { url } }));
    expect(open("https://example.com/a")).toEqual({ kind: "open", url: "https://example.com/a" });
    expect(open("http://example.com")).toBeUndefined();
    expect(open("javascript:alert(1)")).toBeUndefined();
    expect(open("file:///etc/passwd")).toBeUndefined();
    expect(open("不是网址")).toBeUndefined();
    expect(open(undefined)).toBeUndefined();
  });

  it("不认识的动作忽略", () => {
    expect(actionOf(event({ type: "custom", humanFriendlyMessage: "x" }))).toBeUndefined();
  });
});
