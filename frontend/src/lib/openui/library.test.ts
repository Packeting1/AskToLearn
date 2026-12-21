import { createParser } from "@openuidev/react-lang";
import { describe, expect, it } from "vitest";

import { studyLibrary, studyPrompt, studyPromptOptions } from "./library";
import { MAX_RANGE_POINTS, mathFunctions } from "./math";

const PROMPT_FILE = "../../../../backend/src/asktolearn/agents/openui_lang.txt";

function parse(code: string) {
  return createParser(studyLibrary.toJSONSchema(), studyLibrary.root).parse(code);
}

/** 范例的第一行是标题，空行之后才是代码。 */
function codeOf(example: string): string {
  return example.slice(example.indexOf("\n\n") + 2);
}

describe("给模型的组件库", () => {
  it("不含能请求外网的图片组件，也不含弹窗和轮播", () => {
    const names = Object.keys(studyLibrary.components);
    expect(names.filter((name) => /Image|Modal|Carousel|CardBlock/.test(name))).toEqual([]);
    expect(names).toContain("LineChart");
    expect(names).toContain("Slider");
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

  it("Range 含两端、没有浮点尾巴，并限制点数", () => {
    expect(fn("Range")({ start: -1, end: 1, step: 0.5 })).toEqual([-1, -0.5, 0, 0.5, 1]);
    expect(fn("Range")({ start: 0, end: 0.3, step: 0.1 })).toEqual([0, 0.1, 0.2, 0.3]);
    expect(fn("Range")({ start: 0, end: 1e6, step: 1 })).toHaveLength(MAX_RANGE_POINTS);
    expect(fn("Range")({ start: 0, end: 1, step: 0 })).toEqual([]);
    expect(fn("Range")({ start: 2, end: 1, step: 1 })).toEqual([]);
  });

  it("一元函数按元素计算，定义域外给 null", () => {
    expect(fn("Sin")({ x: [0, Math.PI / 2] })).toEqual([0, 1]);
    expect(fn("Sqrt")({ x: [4, -1] })).toEqual([2, null]);
    expect(fn("Ln")({ x: 0 })).toBeNull();
    expect(fn("Exp")({ x: 0 })).toBe(1);
    expect(fn("Pow")({ base: [2, 3], exponent: 2 })).toEqual([4, 9]);
  });
});
