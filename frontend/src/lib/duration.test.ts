import { describe, expect, it } from "vitest";

import { durationLabel, thinkingTitle, waitingLabel } from "./duration";

describe("durationLabel", () => {
  it("一分钟内只写秒，之后写分秒", () => {
    expect(durationLabel(7)).toBe("7 秒");
    expect(durationLabel(59.6)).toBe("1 分");
    expect(durationLabel(65)).toBe("1 分 5 秒");
    expect(durationLabel(120)).toBe("2 分");
  });
});

describe("waitingLabel / thinkingTitle", () => {
  it("不到 1 秒不报数", () => {
    expect(waitingLabel(0)).toBe("思考中…");
    expect(waitingLabel(7)).toBe("思考中… 7 秒");
  });

  it("思考结束后留下用时，没有计时的写思考过程", () => {
    expect(thinkingTitle(true, 3)).toBe("思考中… 3 秒");
    expect(thinkingTitle(false, 12)).toBe("思考了 12 秒");
    expect(thinkingTitle(false, 0)).toBe("思考过程");
  });
});
