/** 答错后的错因 / 变式、答对后的 teach-back：只负责把题面整理成一段可发的提问。 */

export const TEACHING_STEM_LIMIT = 1500;
export const TEACHING_OPTION_LIMIT = 300;

export interface TeachingQuestion {
  stem: string;
  options?: readonly string[];
  /** 学生所选选项的下标；多选传数组。 */
  selected?: number | readonly number[];
  /** 正确答案的选项下标；多选传数组。 */
  correct?: number | readonly number[];
  concept?: string;
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

function optionLetter(index: number): string {
  return index >= 0 && index < LETTERS.length ? LETTERS[index] : String(index + 1);
}

/** 按字（码点）截断，保留一个省略号，结果不超过 limit。 */
function clip(text: string, limit: number): string {
  const chars = Array.from(text.trim());
  if (chars.length <= limit) return chars.join("");
  return `${chars.slice(0, limit - 1).join("")}…`;
}

function indices(value: number | readonly number[] | undefined): number[] {
  if (value === undefined) return [];
  return typeof value === "number" ? [value] : [...value];
}

function optionLines(options: readonly string[]): string {
  return options.map((option, index) => `${optionLetter(index)}. ${clip(option, TEACHING_OPTION_LIMIT)}`).join("\n");
}

function answerLine(label: string, picked: number[], options: readonly string[]): string {
  if (picked.length === 0) return `${label}：未记录`;
  const text = picked
    .map((index) => {
      const option = options[index];
      return option === undefined
        ? optionLetter(index)
        : `${optionLetter(index)}. ${clip(option, TEACHING_OPTION_LIMIT)}`;
    })
    .join("；");
  return `${label}：${text}`;
}

function questionBlocks(input: TeachingQuestion): string[] {
  const blocks = [`题目：\n${clip(input.stem, TEACHING_STEM_LIMIT)}`];
  const options = optionLines(input.options ?? []);
  if (options) blocks.push(`选项：\n${options}`);
  return blocks;
}

function conceptBlock(concept: string | undefined): string {
  const text = concept?.trim();
  return text ? `考点：${text}` : "";
}

/** 「为什么错」：只分析错因，不重讲整题。 */
export function wrongAnalysisPrompt(input: TeachingQuestion): string {
  const options = input.options ?? [];
  return [
    "这道题我答错了。请只分析错因：指出我错在哪一步、误解了什么，不要重讲整题。",
    ...questionBlocks(input),
    answerLine("我的选择", indices(input.selected), options),
    answerLine("正确答案", indices(input.correct), options),
    conceptBlock(input.concept),
    "请用两三句话说明我的错误思路，再点出正确思路的关键一步。",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** 「来一道变式」：同一考点换数字或条件，一次一道。 */
export function variantPrompt(input: TeachingQuestion): string {
  const concept = input.concept?.trim();
  const options = input.options ?? [];
  return [
    `请围绕${concept ? `考点「${concept}」` : "同一个考点"}给我出一道变式题：保持考点和难度不变，只换数字或条件，不要照抄原题；一次只出一道，先不要给答案。`,
    ...questionBlocks(input),
    answerLine("我的选择", indices(input.selected), options),
    answerLine("正确答案", indices(input.correct), options),
    conceptBlock(concept),
    "出完这一道就停，等我作答。",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** 「我讲讲」：学生用自己的话讲思路，AI 只指出漏掉的关键一步。 */
export function teachBackPrompt(input: TeachingQuestion): string {
  const options = input.options ?? [];
  return [
    "这道题我做对了，我想用自己的话讲一遍思路。请先听我讲，只指出我漏掉的关键一步；如果我讲完整了就简短确认，不要重讲整题，也不要直接贴解析。",
    ...questionBlocks(input),
    answerLine("我的选择", indices(input.selected), options),
    answerLine("正确答案", indices(input.correct), options),
    conceptBlock(input.concept),
    "等我说完再回应。",
  ]
    .filter(Boolean)
    .join("\n\n");
}
