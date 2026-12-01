import { describe, expect, it } from "vitest";

import { thinkingOptions } from "./chat";

describe("thinkingOptions", () => {
  it("选好档位、后端也支持时带上 thinking", () => {
    expect(thinkingOptions("max", true)).toEqual({ body: { thinking: "max" } });
    expect(thinkingOptions("off", true)).toEqual({ body: { thinking: "off" } });
  });

  it("默认档位或后端不支持时不带字段", () => {
    expect(thinkingOptions("default", true)).toBeUndefined();
    expect(thinkingOptions("max", false)).toBeUndefined();
  });
});
