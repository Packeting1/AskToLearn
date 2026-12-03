import { describe, expect, it } from "vitest";

import {
  TEACHING_OPTION_LIMIT,
  TEACHING_STEM_LIMIT,
  teachBackPrompt,
  variantPrompt,
  wrongAnalysisPrompt,
} from "./teaching";

const base = {
  stem: "极限 $\\lim_{x\\to0}\\frac{\\sin x}{x}$ 等于？",
  options: ["0", "1", "不存在"],
  selected: 2,
  correct: 1,
  concept: "重要极限",
};

describe("teaching prompts", () => {
  it("错因分析带上题干、选项、所选、正确答案和考点，并说明不重讲整题", () => {
    const text = wrongAnalysisPrompt(base);

    expect(text).toContain("这道题我答错了");
    expect(text).toContain("不要重讲整题");
    expect(text).toContain(base.stem);
    expect(text).toContain("A. 0");
    expect(text).toContain("B. 1");
    expect(text).toContain("C. 不存在");
    expect(text).toContain("我的选择：C");
    expect(text).toContain("正确答案：B");
    expect(text).toContain("考点：重要极限");
  });

  it("变式题围绕同一考点，要求换数字或条件、一次一道、先不给答案", () => {
    const text = variantPrompt(base);

    expect(text).toContain("考点「重要极限」");
    expect(text).toContain("变式题");
    expect(text).toContain("只换数字或条件");
    expect(text).toContain("一次只出一道");
    expect(text).toContain("先不要给答案");
    expect(text).toContain(base.stem);
    expect(text).toContain("我的选择：C");
    expect(text).toContain("正确答案：B");
  });

  it("teach-back 让学生自己讲，只指出漏掉的关键一步", () => {
    const text = teachBackPrompt(base);

    expect(text).toContain("用自己的话");
    expect(text).toContain("只指出我漏掉的关键一步");
    expect(text).toContain("不要重讲整题");
    expect(text).toContain(base.stem);
    expect(text).toContain("正确答案：B");
    expect(text).toContain("考点：重要极限");
  });

  it("多选题用顿号连起所选和正确答案", () => {
    const text = wrongAnalysisPrompt({
      ...base,
      options: ["甲", "乙", "丙", "丁"],
      selected: [0, 2],
      correct: [1, 3],
    });

    expect(text).toContain("我的选择：A. 甲；C. 丙");
    expect(text).toContain("正确答案：B. 乙；D. 丁");
  });

  it("没有考点时也给出完整提问，不出现空的「考点：」", () => {
    const text = wrongAnalysisPrompt({ ...base, concept: "" });

    expect(text).not.toContain("考点：");
    expect(text).toContain("我的选择：C");
  });

  it("题干截到 1500 字、每个选项截到 300 字，不把超长题面整段发出去", () => {
    const stem = "题干".repeat(1200);
    const longOption = "选项".repeat(400);
    const text = wrongAnalysisPrompt({
      ...base,
      stem,
      options: [longOption, ...base.options.slice(1)],
    });

    expect(text).toContain(stem.slice(0, 1000));
    expect(text).not.toContain(stem.slice(0, TEACHING_STEM_LIMIT + 10));
    expect(text).not.toContain(longOption);
    expect(text).toContain("选项".repeat(TEACHING_OPTION_LIMIT / 2 - 1));
  });

  it("teach-back 和变式也沿用同一套截断", () => {
    const stem = "长题".repeat(1000);
    const longOption = "长选项".repeat(200);
    const input = { ...base, stem, options: [longOption, "1", "不存在"] };

    for (const text of [variantPrompt(input), teachBackPrompt(input)]) {
      expect(text).not.toContain(stem);
      expect(text).not.toContain(longOption);
      expect(text).toContain("长题".repeat(700));
    }
  });
});
