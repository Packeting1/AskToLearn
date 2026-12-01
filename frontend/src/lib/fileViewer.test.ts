import { describe, expect, it } from "vitest";

import { fileAnchorId, fileKind, stripUnsafeLinks } from "./fileViewer";

describe("fileKind", () => {
  it("按扩展名认出 PDF、Word 和图片", () => {
    expect(fileKind("真题.pdf")).toBe("pdf");
    expect(fileKind("英语真题.PDF")).toBe("pdf");
    expect(fileKind("笔记.docx")).toBe("word");
    expect(fileKind("旧笔记.doc")).toBe("word");
    expect(fileKind("板书.png")).toBe("image");
    expect(fileKind("照片.JPEG")).toBe("image");
    expect(fileKind("说明.txt")).toBe("other");
    expect(fileKind("旧文档.rtf")).toBe("other");
    expect(fileKind("没有扩展名")).toBe("other");
  });
});

describe("fileAnchorId", () => {
  it("同名同大小得到同一个 id", () => {
    const id = fileAnchorId("真题.pdf", 1024);
    expect(id).toBe("file:真题.pdf:1024");
    expect(fileAnchorId("真题.pdf", 1024)).toBe(id);
    expect(fileAnchorId("真题.pdf", 2048)).not.toBe(id);
  });
});

describe("stripUnsafeLinks", () => {
  it("只留 http(s)、mailto 和页内链接", () => {
    const html =
      '<p><a href="https://a.cn/x?y=1&amp;z=2">好</a><a href="javascript:alert(1)">坏</a>' +
      '<a href=" javascript:alert(2)">坏</a><a href="#note1">页内</a><a href="MAILTO:a@b.cn">邮件</a></p>';

    expect(stripUnsafeLinks(html)).toBe(
      '<p><a href="https://a.cn/x?y=1&amp;z=2">好</a><a>坏</a><a>坏</a>' +
        '<a href="#note1">页内</a><a href="MAILTO:a@b.cn">邮件</a></p>',
    );
  });
});
