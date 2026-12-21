import { library } from "@openuidev/intelligent-ui-library";
import type { PromptOptions } from "@openuidev/react-lang";

import { mathFunctions } from "./math";

/**
 * 不放给模型的组件：
 * - Image / YouTube：地址由模型写，等于让它能向任意网址发请求（联网搜索结果里的提示注入可以借此把学生的话塞进 URL）。
 * - HtmlView：在 iframe 里跑模型写的脚本，还允许加载 CDN 和 https 图片，同样是一条外发通道。
 * - Timer / DatePicker / Code：按钮文字是库里写死的英文（Start、Select a date、Copy），改不了，也不是答疑常用的；代码照常写 Markdown 代码块。
 * 其余是组件库的整套。升级库版本时，提示词快照测试会把新增的组件亮出来，逐个评审后再放行。
 */
export const BLOCKED = ["Image", "YouTube", "HtmlView", "Timer", "DatePicker", "Code"];

/** 给模型的组件库。渲染和生成提示词用同一份，两边不会漂。 */
export const studyLibrary = library.extend({
  components: { remove: BLOCKED },
  functions: { add: mathFunctions },
});

export const studyPromptOptions: PromptOptions = {
  preamble: "openui-lang reference: how to write a small interactive interface that the app renders.",
  examples: [
    String.raw`Example 1 — Concept card with a formula, a warning and follow-up buttons:

root = Col([head, formula, trap, more])
head = Row([Title("洛必达法则", "md"), Badge("极限", "info")], 2)
formula = Math("\\lim_{x\\to a}\\frac{f(x)}{g(x)}=\\lim_{x\\to a}\\frac{f'(x)}{g'(x)}")
trap = Card([Row([Badge("易错", "warning"), Text("先验证条件", "sm", null, "semibold")], 2), Text("分子分母同时趋于 0 或 ∞，且求导后的极限存在（或为 ∞）才能用。", "sm")], "soft")
more = Row([Button("再举个例子", @ToAssistant("再举一个用洛必达法则的例子"), "outline", null, "sm"), Button("出一道练习", @ToAssistant("围绕洛必达法则出一道选择题"), "outline", null, "sm")], 2, null, null, true)`,

    String.raw`Example 2 — Drag a slider and watch the curve change (y = a·sin x):

root = Col([title, amp, chart])
$a = 1
title = Title("y = a·sin x：拖动振幅 a", "md")
amp = Slider($a, 1, 5, 1, "振幅 a")
chart = Chart("line", rows, "x", ["y"], null, null, 220)
rows = @Each(@Range(-6, 6.25, 0.25), "x", {x: x, y: $a * @Sin(x)})`,

    String.raw`Example 3 — Self-check that reveals the explanation (not graded):

root = Card([q, pick, reveal, result])
$pick = ""
$shown = false
q = Text(["p 级数 ", Math("\\sum_{n=1}^{\\infty}\\frac{1}{n^p}", true), " 收敛的条件是？"])
pick = RadioGroup($pick, [{value: "gt", label: "p > 1"}, {value: "le", label: "p ≤ 1"}], null, "pills")
reveal = Button("看解析", @Set($shown, true), "soft", null, "sm", null, $pick == "")
result = $shown ? Card([Badge($pick == "gt" ? "答对了" : "再想想", $pick == "gt" ? "success" : "warning"), Text("p > 1 时收敛；p = 1 是调和级数，发散。", "sm")], "soft") : null`,

    String.raw`Example 4 — Flip cards for memorising (tap a card to flip it):

root = Col([Title("等价无穷小（x→0）", "md"), cards])
cards = Carousel([c1, c2, c3], 200)
c1 = Flashcard("sin x ~ ?", "x", "点击翻面")
c2 = Flashcard("1 − cos x ~ ?", [Math("\\frac{x^2}{2}")], "点击翻面")
c3 = Flashcard("ln(1+x) ~ ?", "x", "点击翻面")`,

    String.raw`Example 5 — Walk through a solution step by step:

root = Card([head, view, nav])
$step = 0
steps = [{t: "因式分解", f: "x^2-5x+6=(x-2)(x-3)"}, {t: "令每个因子为 0", f: "x-2=0\\ \\text{或}\\ x-3=0"}, {t: "得到", f: "x=2\\ \\text{或}\\ x=3"}]
head = Badge("第 " + ($step + 1) + " 步 / 共 3 步", "info")
view = Col([Title(steps[$step].t, "sm"), Math(steps[$step].f)], 2)
nav = Row([Button("上一步", @Set($step, @Clamp($step - 1, 0, 2)), "outline", null, "sm", "arrow-left", $step == 0), Spacer(), Button("下一步", @Set($step, @Clamp($step + 1, 0, 2)), "solid", null, "sm", "arrow-right", $step == 2)], 2)`,

    String.raw`Example 6 — A geometry drawing driven by a slider (the secant of y = x² at x = 1 approaches the tangent as h shrinks):

root = Col([title, pic, hh, info])
$h = 2
title = Title("割线逼近切线：y = x² 在 x = 1 处", "md")
pic = Svg([curve, tangent, secant, p, q], "0 0 240 150", "抛物线 y=x² 上 x=1 处的割线随 h 变小而逼近切线")
curve = Polyline(@Join(@Each(@Range(0, 3.05, 0.1), "x", (30 + 60 * x) + "," + (130 - 12 * x * x)), " "), null, "muted", 2)
tangent = Line(30, 142, 180, 82, "success", 1.5, 0.8)
secant = Line(90, 118, 30 + 60 * (1 + $h), 130 - 12 * (1 + $h) * (1 + $h), "info", 2)
p = Circle(90, 118, 4)
q = Circle(30 + 60 * (1 + $h), 130 - 12 * (1 + $h) * (1 + $h), 4, "info")
hh = Slider($h, 0.1, 2, 0.1, "h")
info = Text("割线斜率 = " + @Round(2 + $h, 2) + "，h → 0 时趋于切线斜率 2", "sm")`,
  ],
  additionalRules: [
    "Use only the components listed above. Image, YouTube, HtmlView, Timer, DatePicker and Code do not exist here: never write them, and never write a URL for a picture. Show things with an Icon, Badges, a Chart, a Table or an Svg drawing; code goes in a Markdown code block outside the fence.",
    "Two components show English unless you pass Chinese: a Flashcard's hint (third argument) is always \"点击翻面\", and a Select's placeholder is a Chinese phrase such as \"请选择\".",
    "Write all visible text in Chinese.",
    "Formulas: Math(\"...\") is a block; Math(\"...\", true) sits inside a Text list: Text([\"已知 \", Math(\"f(x)=x^2\", true), \" 连续\"]). Inside a string literal write every LaTeX backslash twice (\\\\frac, \\\\sum, \\\\to, \\\\theta): a single backslash is mangled by string escapes. Everything else is plain text (Title, Text, Badge, Button, Table cells, chart labels), so use Unicode there (x², ≤, ∞, →).",
    "Make it something the student can do: drag a slider and watch a curve or a drawing move, pick an answer and reveal the explanation, flip cards, step through a solution. Keep values in $variables, compute what is shown with expressions and @functions, and change them with @Set; the page works without sending anything back.",
    "To plot a function: @Range(start, end, step) does not include end, so xs = @Range(-3, 3.25, 0.25); rows = @Each(xs, \"x\", {x: x, y: x * x}); Chart(\"line\", rows, \"x\", [\"y\"]). Besides @Pow and @Sqrt there are @Sin, @Cos, @Tan, @Atan, @Exp and @Ln (radians; a number or a list). Use Chart for data series and Svg for geometry; a Svg shape takes expressions, so $variables can move it.",
    "A Slider needs a $variable that is a number (declare $a = 1). Offer a SegmentedControl or RadioGroup instead of free text wherever the choices are known.",
    "@ToAssistant(\"...\") sends that sentence to the assistant as the student's next message, so write it in first person like the student typing (\"再举个例子\"). It never changes the interface; use @Set / @Reset for that. A Button with no action sends its label. @OpenUrl only for a real https address. What you get back is that sentence (plus the values of the Form it sits in), not the page state.",
    "A self-check inside the page is not graded and not recorded: it only reveals an explanation. Do not present it as an exam.",
    "Keep it small: one focused interface per answer, usually under 40 lines. Do not invent data; if numbers are only illustrative, say so in the text around it.",
    "Spacing has three tiers that nest: inner (gap 1-2) for a title with its tags, group (gap 3-4) between blocks inside a Card, section between the blocks of the page. Leave gap unset on the root Col and on a Card's own contents: the app applies the tiers. Set it on a Row, a Grid or an inner Col.",
    "$variable defaults are literals (numbers, strings, lists, objects), never expressions or @calls. cond ? a : b also picks between components; there is no @If. Use only the listed @functions; you cannot define your own.",
    "@Random, @Pick and @Shuffle give a new value on every evaluation: call them inside @Set, so a click draws once and the page stays still.",
    "Read a number input through @Default and @Clamp with a sensible minimum, e.g. @Clamp(@Default($n, 1), 1, 50), so an empty field cannot divide by zero.",
  ],
};

/** 写进后端提示词的那份参考（后端不跑 JS，提示词在这里生成、提交进仓库）。 */
export function studyPrompt(): string {
  return studyLibrary.prompt({ ...studyPromptOptions, toolCalls: false, bindings: true });
}
