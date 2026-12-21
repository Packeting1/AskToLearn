import { defineFunction } from "@openuidev/react-lang";
import { z } from "zod/v4";

const Num = z.union([z.number(), z.array(z.number())]);

type Scalar = number | null;

/** 算不出来（定义域外、溢出）的点交给图表当"缺失值"，不要让 NaN 把整条线弄断。 */
function finite(value: number): Scalar {
  return Number.isFinite(value) ? value : null;
}

function unary(name: string, description: string, fn: (x: number) => number) {
  return defineFunction({
    name,
    description,
    params: z.object({ x: Num }),
    returns: z.union([z.number(), z.null(), z.array(z.number().nullable())]),
    fn: ({ x }) => (Array.isArray(x) ? x.map((item) => finite(fn(item))) : finite(fn(x))),
  });
}

/** 组件库自带 @Pow / @Sqrt / @Range，缺的是画函数图像要的超越函数。 */
export const mathFunctions = [
  unary("Sin", "Sine (radians); accepts a number or a list.", Math.sin),
  unary("Cos", "Cosine (radians); accepts a number or a list.", Math.cos),
  unary("Tan", "Tangent (radians); accepts a number or a list.", Math.tan),
  unary("Atan", "Arctangent (radians); accepts a number or a list.", Math.atan),
  unary("Exp", "e to the power x; accepts a number or a list.", Math.exp),
  unary("Ln", "Natural logarithm; accepts a number or a list.", Math.log),
];
