import { describe, expect, it } from "vitest";

import { TimeStretcher } from "./stretch";

const SAMPLE_RATE = 24_000;

function sine(frequency: number, seconds: number, amplitude = 0.5): Float32Array {
  const samples = new Float32Array(Math.round(seconds * SAMPLE_RATE));
  for (let i = 0; i < samples.length; i++) {
    samples[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / SAMPLE_RATE);
  }
  return samples;
}

function stretch(input: Float32Array, rate: number, chunk = input.length): Float32Array {
  const stretcher = new TimeStretcher(SAMPLE_RATE, rate);
  const parts: Float32Array[] = [];
  for (let at = 0; at < input.length; at += chunk) {
    parts.push(stretcher.push(input.subarray(at, at + chunk)));
  }
  parts.push(stretcher.flush());
  const out = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** 正向过零的次数除以时长，就是正弦波的频率。 */
function frequencyOf(samples: Float32Array): number {
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) {
    if (samples[i - 1] < 0 && samples[i] >= 0) crossings++;
  }
  return crossings / (samples.length / SAMPLE_RATE);
}

function rms(samples: Float32Array): number {
  return Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
}

describe("TimeStretcher", () => {
  it.each([0.75, 1.25, 1.5, 2])("%s 倍速：时长按倍速缩短，音高和响度不变", (rate) => {
    const input = sine(200, 2);
    const out = stretch(input, rate);

    // 末尾最多多出一两帧（每帧 15 毫秒）的淡出。
    expect(Math.abs(out.length - input.length / rate)).toBeLessThan(0.04 * SAMPLE_RATE);
    // 去掉首尾各 0.1 秒的淡入淡出再比较。
    const middle = out.subarray(0.1 * SAMPLE_RATE, out.length - 0.1 * SAMPLE_RATE);
    expect(frequencyOf(middle)).toBeGreaterThan(196);
    expect(frequencyOf(middle)).toBeLessThan(204);
    expect(rms(middle) / rms(input)).toBeGreaterThan(0.95);
    expect(rms(middle) / rms(input)).toBeLessThan(1.05);
  });

  it("拼接处没有突变", () => {
    const out = stretch(sine(200, 2), 1.5);
    // 200 Hz、振幅 0.5 的正弦波相邻采样最多差 0.026。
    let largest = 0;
    for (let i = 1; i < out.length; i++) largest = Math.max(largest, Math.abs(out[i] - out[i - 1]));
    expect(largest).toBeLessThan(0.06);
  });

  it("输入分成任意大小的块，输出和一次性输入完全一样", () => {
    const input = sine(180, 1);
    const whole = stretch(input, 1.3);

    for (const chunk of [1, 7, 500, 4096]) {
      expect(stretch(input, 1.3, chunk)).toEqual(whole);
    }
  });

  it("flush 之后回到初始状态，可以接着处理下一段", () => {
    const stretcher = new TimeStretcher(SAMPLE_RATE, 1.5);
    const input = sine(200, 1);
    const first = [stretcher.push(input), stretcher.flush()];
    const second = [stretcher.push(input), stretcher.flush()];

    expect(second[0]).toEqual(first[0]);
    expect(second[1]).toEqual(first[1]);
  });

  it("输入比一帧还短也能处理完", () => {
    const out = stretch(new Float32Array(50).fill(0.3), 2);
    expect(out.length).toBeGreaterThan(0);
  });
});
