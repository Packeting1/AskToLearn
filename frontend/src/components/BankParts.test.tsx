// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";

import { optionLetter } from "./BankParts";

describe("optionLetter", () => {
  it("26 个以内的选项用 A–Z", () => {
    expect(optionLetter(0)).toBe("A");
    expect(optionLetter(1)).toBe("B");
    expect(optionLetter(25)).toBe("Z");
  });

  it("超过 26 个选项退回题内序号，不出现 undefined 或标点", () => {
    expect(optionLetter(26)).toBe("27");
    expect(optionLetter(99)).toBe("100");
  });
});
