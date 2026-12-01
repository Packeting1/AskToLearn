import { describe, expect, it } from "vitest";

import { fileId } from "./fileId";

function file(content: Uint8Array | string, name = "a.pdf"): File {
  return new File([content as BlobPart], name);
}

function filled(size: number, value: number): Uint8Array {
  return new Uint8Array(size).fill(value);
}

describe("fileId", () => {
  it("是 16 位十六进制，同内容改名后不变", async () => {
    const id = await fileId(file("真题内容", "真题.pdf"));
    expect(id).toMatch(/^[0-9a-f]{16}$/);
    expect(await fileId(file("真题内容", "另一个名字.pdf"))).toBe(id);
  });

  it("同名同大小、内容不同的文件不一样", async () => {
    expect(await fileId(file("甲乙丙丁"))).not.toBe(await fileId(file("甲乙丙戊")));
  });

  it("内容相同、大小不同的文件不一样", async () => {
    expect(await fileId(file(filled(10, 1)))).not.toBe(await fileId(file(filled(11, 1))));
  });

  it("不足 128 KB 的小文件整份参与，改动任何一个字节都会变", async () => {
    const small = filled(100 * 1024, 7);
    const changed = small.slice();
    changed[70 * 1024] = 8;
    expect(await fileId(file(changed))).not.toBe(await fileId(file(small)));
  });

  it("大文件只看头尾：中间改动不影响，头尾改动会变", async () => {
    const big = filled(1024 * 1024, 3);
    const middle = big.slice();
    middle[512 * 1024] = 9;
    const tail = big.slice();
    tail[big.length - 1] = 9;
    const id = await fileId(file(big));
    expect(await fileId(file(middle))).toBe(id);
    expect(await fileId(file(tail))).not.toBe(id);
  });
});
