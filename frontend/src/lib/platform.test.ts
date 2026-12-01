import { describe, expect, it } from "vitest";

import { isIOSDevice } from "./platform";

describe("isIOSDevice", () => {
  it("识别 iPhone 和旧版 iPad", () => {
    const agent = "Mozilla/5.0 (iPad; CPU OS 15_0 like Mac OS X)";
    expect(isIOSDevice({ userAgent: agent, platform: "iPad", maxTouchPoints: 5 })).toBe(true);
  });

  it("识别报告成 Mac 的 iPadOS", () => {
    expect(isIOSDevice({ userAgent: "Mozilla/5.0 (Macintosh)", platform: "MacIntel", maxTouchPoints: 5 })).toBe(true);
  });

  it("不把 Windows 和真正的 Mac 当作 iOS", () => {
    expect(isIOSDevice({ userAgent: "Mozilla/5.0 (Windows NT 10.0)", platform: "Win32", maxTouchPoints: 0 })).toBe(false);
    expect(isIOSDevice({ userAgent: "Mozilla/5.0 (Macintosh)", platform: "MacIntel", maxTouchPoints: 0 })).toBe(false);
  });
});
