import { describe, expect, it } from "vitest";

import { columnsForOptions } from "./optionLayout";

const wide = { available: 900, maxTextWidth: 60 };
const narrow = { available: 220, maxTextWidth: 160 };

describe("columnsForOptions", () => {
  it("四个短选项放得下就排一行四个", () => {
    expect(columnsForOptions({ count: 4, ...wide })).toBe(4);
  });

  it("放不下四个但放得下两个时排 2×2，不会排成 3+1", () => {
    // 三个选项宽约 3 * 68 + 16 = 220，四个放不下；2 列放得下。
    expect(columnsForOptions({ count: 4, available: 250, maxTextWidth: 60 })).toBe(2);
  });

  it("长选项退回一行一个", () => {
    expect(columnsForOptions({ count: 4, ...narrow })).toBe(1);
  });

  it("三个选项要么一行三个，要么一行一个，不出现 2+1", () => {
    expect(columnsForOptions({ count: 3, ...wide })).toBe(3);
    expect(columnsForOptions({ count: 3, available: 250, maxTextWidth: 60 })).toBe(1);
  });

  it("五个选项在四列上限内没有整除列数，退回一行一个", () => {
    expect(columnsForOptions({ count: 5, ...wide })).toBe(1);
  });

  it("六个选项优先排三列两行", () => {
    expect(columnsForOptions({ count: 6, ...wide })).toBe(3);
  });

  it("两个选项在放得下时并排", () => {
    expect(columnsForOptions({ count: 2, ...wide })).toBe(2);
  });

  it("没有可用宽度时按一行一个处理", () => {
    expect(columnsForOptions({ count: 4, available: 0, maxTextWidth: 20 })).toBe(1);
  });
});
