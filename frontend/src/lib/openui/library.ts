import type { ComponentGroup, PromptOptions } from "@openuidev/react-lang";
import { createLibrary } from "@openuidev/react-lang";
import { openuiLibrary } from "@openuidev/react-ui/genui-lib";

import { mathFunctions } from "./math";
import { Callout, Steps } from "./overrides";

/**
 * 模型能用的组件。白名单：上游以后新增的组件不会自动放给模型。
 * 没有 Image / ImageBlock / ImageGallery：图片地址由模型写，等于让它能向任意网址发请求
 * （联网搜索结果里的提示注入可以借此把学生的话塞进 URL）。也没有 Modal、Carousel 和各种商品卡。
 */
const ALLOWED = [
  "Stack", "Tabs", "TabItem", "Accordion", "AccordionItem", "Steps", "StepsItem", "Separator",
  "Card", "CardHeader", "TextContent", "MarkDownRenderer", "Callout", "CodeBlock", "InlineHeader",
  "Table", "Col",
  "BarChart", "LineChart", "AreaChart", "RadarChart", "HorizontalBarChart", "Series",
  "PieChart", "RadialChart", "SingleStackedBarChart", "ScatterChart", "ScatterSeries", "Point",
  "Form", "FormControl", "Input", "TextArea", "Select", "SelectItem", "Slider",
  "CheckBoxGroup", "CheckBoxItem", "RadioGroup", "RadioItem", "Chips", "ChipItem",
  "Button", "Buttons", "Tag", "TagBlock", "Icon", "EntityList",
] as const;

const allowed = new Set<string>(ALLOWED);
const replacements: Record<string, (typeof openuiLibrary.components)[string]> = { Callout, Steps };

const GROUPS: ComponentGroup[] = [
  {
    name: "Layout",
    components: ["Stack", "Tabs", "TabItem", "Accordion", "AccordionItem", "Steps", "StepsItem", "Separator"],
    notes: [
      "- Stack direction \"row\" + wrap=true puts blocks side by side and wraps on narrow screens.",
      "- Tabs: alternative views of the same thing (two methods, before/after). Accordion: optional detail the student may skip. Steps: a solution walked through in order.",
    ],
  },
  {
    name: "Content",
    components: ["Card", "CardHeader", "TextContent", "MarkDownRenderer", "Callout", "CodeBlock", "InlineHeader"],
    notes: [
      "- TextContent renders Markdown and LaTeX. Write inline and display math alike as $$...$$, e.g. $$x^2$$ or $$\\\\int_0^1 x\\\\,dx$$.",
      "- Callout variants: info = a key idea, warning = a common trap, success = a conclusion, error = a wrong approach.",
    ],
  },
  {
    name: "Tables",
    components: ["Table", "Col"],
    notes: [
      "- Table is column-oriented: Table([Col(\"Method\", methods), Col(\"When to use\", uses)]). Every Col gets an array of the same length.",
    ],
  },
  {
    name: "Charts (2D)",
    components: ["BarChart", "LineChart", "AreaChart", "RadarChart", "HorizontalBarChart", "Series"],
    notes: [
      "- labels must be strings. Numbers need \"\" + x, e.g. @Each(xs, \"x\", \"\" + x).",
      "- To plot a function: xs = @Range(-3, 3, 0.25); ys = @Each(xs, \"x\", x * x); LineChart(@Each(xs, \"x\", \"\" + x), [Series(\"y\", ys)], \"natural\").",
    ],
  },
  {
    name: "Charts (1D)",
    components: ["PieChart", "RadialChart", "SingleStackedBarChart"],
  },
  {
    name: "Charts (Scatter)",
    components: ["ScatterChart", "ScatterSeries", "Point"],
  },
  {
    name: "Forms",
    components: [
      "Form", "FormControl", "Input", "TextArea", "Select", "SelectItem", "Slider",
      "CheckBoxGroup", "CheckBoxItem", "RadioGroup", "RadioItem", "Chips", "ChipItem",
    ],
    notes: [
      "- Slider's bound $variable is an array: declare $a = [1], read it as $a[0].",
      "- Slider moves in whole numbers only (a step below 1 becomes 1). For decimals, slide over integers and divide in an expression: min 1, max 30, then use $k[0] / 10.",
      "- A Form needs its Buttons as the second argument. A button with @ToAssistant sends the form's values to the assistant along with the message.",
      "- Define one FormControl per field so fields stream in one by one.",
    ],
  },
  {
    name: "Buttons",
    components: ["Button", "Buttons"],
  },
  {
    name: "Data Display",
    components: ["Tag", "TagBlock", "Icon", "EntityList"],
  },
];

export const studyPromptOptions: PromptOptions = {
  preamble: "openui-lang reference: how to write a small interactive interface that the app renders.",
  examples: [
    String.raw`Example 1 — Concept card with a formula and a warning:

root = Stack([head, formula, tip])
head = CardHeader("洛必达法则", "适用于 0/0 或 ∞/∞ 型未定式")
formula = TextContent("$$\\lim_{x\\to a}\\frac{f(x)}{g(x)}=\\lim_{x\\to a}\\frac{f'(x)}{g'(x)}$$")
tip = Callout("warning", "先验证条件", "分子分母同时趋于 0 或 ∞，且求导后的极限存在（或为 ∞），才能用。")`,

    String.raw`Example 2 — Drag a slider and watch the curve change (y = a·sin x):

root = Stack([title, amp, chart])
$a = [1]
title = TextContent("y = a·sin x，拖动振幅 a", "large-heavy")
amp = Slider("a", "continuous", 1, 5, 1, [1], "振幅 a", null, $a)
chart = LineChart(labels, [Series("y", ys)], "natural", "x", "y")
xs = @Range(-6.3, 6.3, 0.3)
labels = @Each(xs, "x", "" + @Round(x, 1))
ys = @Each(xs, "x", $a[0] * @Sin(x))`,

    String.raw`Example 3 — Compare methods in a table, then show the data as a chart:

root = Stack([title, tbl, chart])
title = TextContent("三种求极限方法的适用面", "large-heavy")
tbl = Table([Col("方法", methods), Col("典型题型", kinds), Col("易错点", traps)])
methods = ["等价无穷小", "洛必达", "泰勒展开"]
kinds = ["乘除中的因子", "0/0、∞/∞", "多项式差、含 sin x、e^x"]
traps = ["加减中不能直接替换", "条件没验证就用", "展开阶数不够"]
chart = BarChart(["2021", "2022", "2023"], [Series("考到次数", [2, 3, 3])], "grouped")`,

    String.raw`Example 4 — Walk through a solution step by step:

root = Stack([title, steps])
title = TextContent("解 x² − 5x + 6 = 0", "large-heavy")
steps = Steps([s1, s2, s3])
s1 = StepsItem("因式分解", "$$x^2-5x+6=(x-2)(x-3)$$")
s2 = StepsItem("令每个因子为 0", "$$x-2=0$$ 或 $$x-3=0$$")
s3 = StepsItem("得到", "$$x=2$$ 或 $$x=3$$")`,

    String.raw`Example 5 — Quick self-check that reveals the explanation (not graded):

root = Stack([q, pick, reveal, result])
$choice = ""
$shown = false
q = TextContent("级数 $$\\sum\\frac{1}{n^p}$$ 收敛的条件是？")
pick = RadioGroup("choice", [RadioItem("p > 1", "", "gt"), RadioItem("p ≤ 1", "", "le")], null, null, $choice)
reveal = Button("看解析", @Set($shown, true), "secondary")
result = $shown ? Callout("success", "p > 1 时收敛", "这是 p 级数的结论；p = 1 是调和级数，发散。") : null`,

    String.raw`Example 6 — Ask the assistant to continue (a button sends this as the student's next message):

root = Stack([note, more])
note = Callout("info", "小结", "同阶无穷小的比值极限是非零常数。")
more = Buttons([Button("再举个例子", @ToAssistant("再举一个同阶无穷小的例子")), Button("出一道练习", @ToAssistant("围绕同阶无穷小出一道选择题"))])`,
  ],
  additionalRules: [
    "Use only components that have their own signature line above. Names that appear only inside a type list (Image, Modal, Carousel, SnippetCardBlock ...) do not exist here: never write them.",
    "Write all visible text in Chinese.",
    "Formulas: wrap LaTeX in double dollars $$...$$ (a single $ is plain text). Inside a string literal write every LaTeX backslash twice (\\\\frac, \\\\sum, \\\\to, \\\\theta): a single backslash is mangled by string escapes. Math renders only in TextContent, a Callout's description and a StepsItem's details; table cells, buttons, labels and chart text are plain, so use Unicode there (x², ≤, ∞, →).",
    "Keep it small: one focused interface, usually under 40 lines. Do not invent data; if numbers are only illustrative, say so in the text.",
    "A button either explains something with @ToAssistant(\"...\") or changes the interface with @Set / @Reset. @OpenUrl only for a real https address.",
  ],
};

/** 给模型的组件库。渲染和生成提示词用同一份，两边不会漂。 */
export const studyLibrary = createLibrary({
  root: "Stack",
  components: Object.values(openuiLibrary.components)
    .filter((component) => allowed.has(component.name))
    .map((component) => replacements[component.name] ?? component),
  componentGroups: GROUPS,
  functions: mathFunctions,
});

/** 写进后端提示词的那份参考（后端不跑 JS，提示词在这里生成、提交进仓库）。 */
export function studyPrompt(): string {
  return studyLibrary.prompt({ ...studyPromptOptions, toolCalls: false, bindings: true });
}
