import { defineFunction } from "@openuidev/react-lang";
import { z } from "zod/v4";

/** 一条曲线最多画这么多点：再多图表画不动，也没有读者看得清。 */
export const MAX_RANGE_POINTS = 400;

const Num = z.union([z.number(), z.array(z.number())]);

/** 算不出来（定义域外、溢出）的点交给图表当"缺失值"，不要让 NaN 把整条线弄断。 */
function finite(value: number): number | null {
  return Number.isFinite(value) ? value : null;
}

type Scalar = number | null;

function mapNumbers(value: number | number[], fn: (x: number) => number): Scalar | Scalar[] {
  return Array.isArray(value) ? value.map((x) => finite(fn(x))) : finite(fn(value));
}

function unary(name: string, description: string, fn: (x: number) => number) {
  return defineFunction({
    name,
    description,
    params: z.object({ x: Num }),
    returns: z.union([z.number(), z.null(), z.array(z.number().nullable())]),
    fn: ({ x }) => mapNumbers(x, fn),
  });
}

export const range = defineFunction({
  name: "Range",
  description: `Evenly spaced numbers from start to end inclusive, e.g. @Range(-3, 3, 0.5). At most ${MAX_RANGE_POINTS} points. Use it as the x values of a plot.`,
  params: z.object({ start: z.number(), end: z.number(), step: z.number() }),
  returns: z.array(z.number()),
  fn: ({ start, end, step }) => {
    if (!(step > 0) || end < start) return [];
    const count = Math.min(MAX_RANGE_POINTS, Math.floor((end - start) / step + 1e-9) + 1);
    // 乘法而不是累加，避免 0.1 累加出来的浮点误差让 x 值长成 0.30000000000000004。
    return Array.from({ length: count }, (_, i) => Number((start + i * step).toFixed(10)));
  },
});

export const pow = defineFunction({
  name: "Pow",
  description: "base raised to exponent; base may be a number or a list.",
  params: z.object({ base: Num, exponent: z.number() }),
  returns: z.union([z.number(), z.null(), z.array(z.number().nullable())]),
  fn: ({ base, exponent }) => mapNumbers(base, (x) => x ** exponent),
});

/** 内置的 @Round 等只有四则运算，画函数图像要的数学函数在这里补。 */
export const mathFunctions = [
  range,
  pow,
  unary("Sin", "Sine (radians); accepts a number or a list.", Math.sin),
  unary("Cos", "Cosine (radians); accepts a number or a list.", Math.cos),
  unary("Tan", "Tangent (radians); accepts a number or a list.", Math.tan),
  unary("Atan", "Arctangent (radians); accepts a number or a list.", Math.atan),
  unary("Exp", "e to the power x; accepts a number or a list.", Math.exp),
  unary("Ln", "Natural logarithm; accepts a number or a list.", Math.log),
  unary("Sqrt", "Square root; accepts a number or a list.", Math.sqrt),
];
