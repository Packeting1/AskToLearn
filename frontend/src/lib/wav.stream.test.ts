import { describe, expect, it } from "vitest";

import { WavStreamDecoder } from "./wav";

interface WavOptions {
  samples: number[];
  sampleRate?: number;
  channels?: number;
  float?: boolean;
  /** 覆盖 data 块头里写的长度，比如流式 WAV 的 0xFFFFFFFF。 */
  dataSize?: number;
  /** 在 fmt 和 data 之间插一个别的块。 */
  extra?: boolean;
}

function wav({ samples, sampleRate = 24_000, channels = 1, float, dataSize, extra }: WavOptions) {
  const width = float ? 4 : 2;
  const data = new Uint8Array(samples.length * width);
  const dataView = new DataView(data.buffer);
  samples.forEach((sample, index) => {
    if (float) dataView.setFloat32(index * 4, sample, true);
    else dataView.setInt16(index * 2, Math.round(sample * 0x8000), true);
  });

  const listBody = new TextEncoder().encode("INFOabc"); // 奇数长度，后面有 1 字节填充
  const parts: Uint8Array[] = [];
  const chunk = (id: string, body: Uint8Array, size = body.length) => {
    const head = new Uint8Array(8);
    head.set(new TextEncoder().encode(id));
    new DataView(head.buffer).setUint32(4, size, true);
    parts.push(head, body, ...(body.length % 2 ? [new Uint8Array(1)] : []));
  };

  const fmt = new Uint8Array(16);
  const fmtView = new DataView(fmt.buffer);
  fmtView.setUint16(0, float ? 3 : 1, true);
  fmtView.setUint16(2, channels, true);
  fmtView.setUint32(4, sampleRate, true);
  fmtView.setUint32(8, sampleRate * channels * width, true);
  fmtView.setUint16(12, channels * width, true);
  fmtView.setUint16(14, width * 8, true);

  chunk("fmt ", fmt);
  if (extra) chunk("LIST", listBody);
  chunk("data", data, dataSize);

  const body = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 4));
  body.set(new TextEncoder().encode("WAVE"));
  let offset = 4;
  for (const part of parts) {
    body.set(part, offset);
    offset += part.length;
  }
  const head = new Uint8Array(8);
  head.set(new TextEncoder().encode("RIFF"));
  new DataView(head.buffer).setUint32(4, body.length, true);
  return concat([head, body]);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function decode(bytes: Uint8Array, pieceSize = bytes.length) {
  const decoder = new WavStreamDecoder();
  const chunks = [];
  for (let at = 0; at < bytes.length; at += pieceSize) {
    chunks.push(...decoder.push(bytes.subarray(at, at + pieceSize)));
  }
  const samples = concat(chunks.map((chunk) => new Uint8Array(chunk.samples.buffer)));
  return { chunks, samples: new Float32Array(samples.buffer) };
}

describe("WavStreamDecoder", () => {
  it("解出 16 位 PCM 和采样率", () => {
    const { chunks, samples } = decode(wav({ samples: [0, 0.5, -0.5, 0.25] }));

    expect(chunks[0].sampleRate).toBe(24_000);
    expect(Array.from(samples)).toEqual([0, 0.5, -0.5, 0.25]);
  });

  it("一个字节一个字节地喂，结果和一次喂完一样", () => {
    const bytes = wav({ samples: [0.1, -0.2, 0.3, -0.4, 0.5] });
    expect(decode(bytes, 1).samples).toEqual(decode(bytes).samples);
  });

  it("首尾相连的多个文件依次解出，每块各带自己的文件头", () => {
    const bytes = concat([
      wav({ samples: [0.5, 0.5] }),
      wav({ samples: [-0.5], sampleRate: 16_000 }),
      wav({ samples: [0.25, 0.25, 0.25] }),
    ]);

    for (const piece of [bytes.length, 5, 1]) {
      const { chunks, samples } = decode(bytes, piece);
      expect(Array.from(samples)).toEqual([0.5, 0.5, -0.5, 0.25, 0.25, 0.25]);
      expect(new Set(chunks.map((chunk) => chunk.sampleRate))).toEqual(new Set([24_000, 16_000]));
    }
  });

  it("没有写明长度的流式 WAV 一直读到结束", () => {
    const { samples } = decode(wav({ samples: [0.5, -0.5, 0.25], dataSize: 0xffff_ffff }), 3);
    expect(Array.from(samples)).toEqual([0.5, -0.5, 0.25]);
  });

  it("跳过 fmt 和 data 之间的其他块", () => {
    const { samples } = decode(wav({ samples: [0.5, -0.5], extra: true }), 4);
    expect(Array.from(samples)).toEqual([0.5, -0.5]);
  });

  it("多声道取平均，支持 32 位浮点", () => {
    const { samples } = decode(wav({ samples: [1, 0, 0.5, 0.25], channels: 2, float: true }));
    expect(Array.from(samples)).toEqual([0.5, 0.375]);
  });

  it("不是 WAV 或格式不支持时报错", () => {
    const decoder = new WavStreamDecoder();
    expect(() => decoder.push(new TextEncoder().encode("ID3\u0004mp3 data here"))).toThrow(
      "无法识别",
    );

    const bytes = wav({ samples: [0] });
    new DataView(bytes.buffer).setUint16(20, 6, true); // a-law
    expect(() => new WavStreamDecoder().push(bytes)).toThrow("不支持");
  });
});
