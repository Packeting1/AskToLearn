import { describe, expect, it } from "vitest";

import { WINDOW_CONTROLS_TOP, iosMajorVersion, windowControlInset } from "./windowControls";

const IPAD_UA = "Mozilla/5.0 (iPad; CPU OS 26_0 like Mac OS X) AppleWebKit/605.1.15";

function metrics(overrides: Partial<Parameters<typeof windowControlInset>[0]> = {}) {
  return {
    userAgent: IPAD_UA,
    screenWidth: 1024,
    screenHeight: 1366,
    innerWidth: 1024,
    innerHeight: 1366,
    ...overrides,
  };
}

describe("iOS 窗口控件让位", () => {
  it("从 UA 里取 iOS 主版本号", () => {
    expect(iosMajorVersion(IPAD_UA)).toBe(26);
    expect(iosMajorVersion("Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X)")).toBe(18);
    expect(iosMajorVersion("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBeNull();
  });

  it("iPadOS 26 窗口化时留一条", () => {
    expect(windowControlInset(metrics({ innerWidth: 800, innerHeight: 1100 }))).toBe(WINDOW_CONTROLS_TOP);
    // 只在一个方向上变小也算窗口化。
    expect(windowControlInset(metrics({ innerHeight: 1200 }))).toBe(WINDOW_CONTROLS_TOP);
  });

  it("全屏（窗口和屏幕一样大）时不占位", () => {
    expect(windowControlInset(metrics())).toBe(0);
    expect(windowControlInset(metrics({ screenWidth: 1366, screenHeight: 1024, innerWidth: 1366, innerHeight: 1024 }))).toBe(0);
  });

  it("iOS 26 以前（Stage Manager 的旧窗口）不留", () => {
    expect(
      windowControlInset(metrics({ userAgent: "Mozilla/5.0 (iPad; CPU OS 18_6 like Mac OS X)", innerWidth: 700 })),
    ).toBe(0);
  });

  it("iPhone 上永远不留", () => {
    expect(
      windowControlInset(
        metrics({
          userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)",
          screenWidth: 390,
          screenHeight: 844,
          innerWidth: 390,
          innerHeight: 844,
        }),
      ),
    ).toBe(0);
  });
});
