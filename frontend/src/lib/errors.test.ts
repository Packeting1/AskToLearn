import { describe, expect, it } from "vitest";

import { describeError } from "./errors";

describe("describeError", () => {
  it.each(["Failed to fetch", "NetworkError when attempting to fetch resource.", "Load failed"])(
    "把浏览器的网络错误“%s”转成可操作的提示",
    (message) => {
      expect(describeError(new Error(message))).toContain("无法连接后端");
    },
  );

  it("后端返回的 JSON 错误只显示 detail", () => {
    expect(describeError(new Error('{"detail":"访问令牌无效"}'))).toBe("访问令牌无效");
  });

  it("其他错误保持原文", () => {
    expect(describeError(new Error("模型服务出错"))).toBe("模型服务出错");
    expect(describeError(new Error('{"detail":[{"msg":"x"}]}'))).toBe('{"detail":[{"msg":"x"}]}');
  });
});
