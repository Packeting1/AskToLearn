import { describe, expect, it } from "vitest";

import { encodeWav } from "./wav";

async function bytesOf(blob: Blob): Promise<DataView> {
  return new DataView(await blob.arrayBuffer());
}

describe("encodeWav", () => {
  it("写出 16 位单声道 PCM 的 WAV 头", async () => {
    const wav = encodeWav(new Float32Array(100), 16_000);
    const view = await bytesOf(wav);
    const tag = (offset: number) =>
      String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(offset + i)));

    expect(wav.type).toBe("audio/wav");
    expect(wav.size).toBe(44 + 200);
    expect(tag(0)).toBe("RIFF");
    expect(view.getUint32(4, true)).toBe(36 + 200);
    expect(tag(8)).toBe("WAVE");
    expect(tag(12)).toBe("fmt ");
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint32(28, true)).toBe(32_000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(tag(36)).toBe("data");
    expect(view.getUint32(40, true)).toBe(200);
  });

  it("把样本换算成 16 位整数并限制在范围内", async () => {
    const view = await bytesOf(encodeWav(new Float32Array([0, 1, -1, 2, -2, 0.5]), 16_000));
    const sample = (index: number) => view.getInt16(44 + index * 2, true);

    expect(sample(0)).toBe(0);
    expect(sample(1)).toBe(32767);
    expect(sample(2)).toBe(-32768);
    expect(sample(3)).toBe(32767);
    expect(sample(4)).toBe(-32768);
    expect(sample(5)).toBe(Math.trunc(0.5 * 0x7fff));
  });
});
