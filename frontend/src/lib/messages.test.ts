import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { sourcesOf, textOf } from "./messages";

function assistant(parts: UIMessage["parts"]): UIMessage {
  return { id: "a", role: "assistant", parts };
}

describe("sourcesOf", () => {
  it("取出来源网页，同一个网址只留一条，没有标题时用网址代替", () => {
    const message = assistant([
      { type: "source-url", sourceId: "1", url: "https://a.com/x", title: "甲" },
      { type: "text", text: "回答" },
      { type: "source-url", sourceId: "2", url: "https://a.com/x", title: "甲（重复）" },
      { type: "source-url", sourceId: "3", url: "https://b.com/" },
    ]);

    expect(sourcesOf(message)).toEqual([
      { key: "https://a.com/x", title: "甲", url: "https://a.com/x" },
      { key: "https://b.com/", title: "https://b.com/", url: "https://b.com/" },
    ]);
  });

  it("没有来源时返回空数组，也不影响正文", () => {
    const message = assistant([{ type: "text", text: "只有正文" }]);

    expect(sourcesOf(message)).toEqual([]);
    expect(textOf(message)).toBe("只有正文");
  });
});
