import { createParser } from "@openuidev/react-lang";
import { describe, expect, it } from "vitest";

import { BLOCKED, studyLibrary, studyPrompt, studyPromptOptions } from "./library";
import { mathFunctions } from "./math";

const PROMPT_FILE = "../../../../backend/src/asktolearn/agents/openui_lang.txt";

function parse(code: string) {
  return createParser(studyLibrary.toJSONSchema(), studyLibrary.root).parse(code);
}

/** 范例的第一行是标题，空行之后才是代码。 */
function codeOf(example: string): string {
  return example.slice(example.indexOf("\n\n") + 2);
}

describe("给模型的组件库", () => {
  it("不含内嵌第三方播放器或写死英文的组件，也不在任何父组件的可选类型里", () => {
    expect(Object.keys(studyLibrary.components).filter((name) => BLOCKED.includes(name))).toEqual([]);
    expect(studyPrompt()).not.toMatch(/\b(YouTube|Timer|DatePicker|Code)\(/);
    for (const name of ["Chart", "Slider", "Math", "Svg", "Flashcard", "Button", "Image", "HtmlView"]) {
      expect(studyLibrary.components).toHaveProperty(name);
    }
  });

  it("每个范例都能无错解析", () => {
    for (const example of studyPromptOptions.examples ?? []) {
      const result = parse(codeOf(example));
      expect({ example: example.split("\n")[0], errors: result.meta.errors }).toEqual({
        example: example.split("\n")[0],
        errors: [],
      });
      expect(result.root).not.toBeNull();
    }
  });

  it("提示词和后端用的那份一致（pnpm exec vitest run src/lib/openui -u 重新生成）", async () => {
    await expect(studyPrompt()).toMatchFileSnapshot(PROMPT_FILE);
  });
});

describe("数学函数", () => {
  const fn = (name: string) => {
    const found = mathFunctions.find((item) => item.name === name);
    if (!found) throw new Error(name);
    return found.fn as (args: Record<string, unknown>) => unknown;
  };

  it("按元素计算，定义域外给 null，不让 NaN 弄断曲线", () => {
    expect(fn("Sin")({ x: [0, Math.PI / 2] })).toEqual([0, 1]);
    expect(fn("Ln")({ x: [Math.E, 0, -1] })).toEqual([1, null, null]);
    expect(fn("Exp")({ x: 0 })).toBe(1);
    expect(fn("Tan")({ x: Math.PI / 4 })).toBeCloseTo(1);
    expect(fn("Atan")({ x: 1 })).toBeCloseTo(Math.PI / 4);
    expect(fn("Cos")({ x: 0 })).toBe(1);
  });

  it("库里有这些函数，可以在程序里调用", () => {
    expect(Object.keys(studyLibrary.functions)).toEqual(expect.arrayContaining(["Range", "Sin", "Ln", "Pow"]));
    expect(parse('root = Col([Text("" + @Sin(0))])').meta.errors).toEqual([]);
  });
});
