/** 回答里放生成式界面的围栏语言。 */
export const GENERATIVE_LANGUAGES: ReadonlySet<string> = new Set(["openui", "openui-lang"]);

const OPEN = /^\s*```\s*openui(?:-lang)?\b/i;
const CLOSE = /^\s*```\s*$/;

/**
 * 去掉回答里的生成式界面围栏（没写完的围栏连同后面的内容一起去掉）。
 * 复制、收藏和猜追问都只要文字：围栏里的代码对人和对追问建议都是噪音。
 */
export function stripGenerativeUi(markdown: string): string {
  if (!markdown.includes("```")) return markdown;
  const kept: string[] = [];
  let inside = false;
  for (const line of markdown.split("\n")) {
    if (inside) {
      if (CLOSE.test(line)) inside = false;
      continue;
    }
    if (OPEN.test(line)) {
      inside = true;
      continue;
    }
    kept.push(line);
  }
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
