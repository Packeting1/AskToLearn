import { describe, expect, it, vi } from "vitest";

import { SentencePlayer } from "./player";
import { encodeWav } from "./wav";

class FakeSource {
  buffer: { duration: number } | null = null;
  startedAt: number | undefined;
  stopped = false;
  onended: (() => void) | null = null;
  connect() {}
  start(at?: number) {
    this.startedAt = at;
  }
  stop() {
    this.stopped = true;
    this.onended?.();
  }
  /** 模拟播放结束。 */
  end() {
    this.onended?.();
  }
}

class FakeContext {
  currentTime = 0;
  sampleRate = 48_000;
  destination = {};
  created: FakeSource[] = [];
  resume = vi.fn(() => Promise.resolve());
  close = vi.fn(() => Promise.resolve());
  createBuffer(_channels: number, length: number, sampleRate: number) {
    return { duration: length / sampleRate, getChannelData: () => new Float32Array(length) };
  }
  createBufferSource() {
    const source = new FakeSource();
    this.created.push(source);
    return source;
  }
  /** 去掉 prime() 排的那一个采样点静音，只看真正的语音片段。 */
  get speech() {
    return this.created.slice(1);
  }
}

async function wavBytes(seconds: number, sampleRate = 24_000): Promise<Uint8Array> {
  const samples = new Float32Array(Math.round(seconds * sampleRate)).fill(0.2);
  return new Uint8Array(await encodeWav(samples, sampleRate).arrayBuffer());
}

/** 可以手动一块一块往里送数据的字节流。 */
function controlledStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  return { stream, push: (bytes: Uint8Array) => controller.enqueue(bytes), close: () => controller.close() };
}

function streamOf(...parts: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      parts.forEach((part) => controller.enqueue(part));
      controller.close();
    },
  });
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(synthesize: ConstructorParameters<typeof SentencePlayer>[0]) {
  const context = new FakeContext();
  const player = new SentencePlayer(synthesize, () => context as unknown as AudioContext);
  return { context, player };
}

describe("SentencePlayer", () => {
  it("收到的音频块首尾相接地排进时间轴，不等整句合成完", async () => {
    const audio = controlledStream();
    const { context, player } = setup(() => Promise.resolve(audio.stream));
    const playing = vi.fn();

    player.begin(playing);
    player.enqueue(["第一句。"]);
    audio.push(await wavBytes(0.5));
    await tick();

    // 流还没结束，第一块已经排上了，而且通知了界面"开始播放"。
    expect(context.speech).toHaveLength(1);
    expect(context.speech[0].startedAt).toBeCloseTo(0.03);
    expect(playing).toHaveBeenCalledTimes(1);

    audio.push(await wavBytes(0.25));
    await tick();
    expect(context.speech[1].startedAt).toBeCloseTo(0.53);
    expect(playing).toHaveBeenCalledTimes(1);
  });

  it("下一句接在上一句后面，全部播完 finish 才结束", async () => {
    const bodies = [await wavBytes(0.5), await wavBytes(0.5)];
    const { context, player } = setup(() => Promise.resolve(streamOf(bodies.shift()!)));

    player.begin();
    player.enqueue(["一。", "二。"]);
    const done = vi.fn();
    const finished = player.finish().then(done);
    await tick();
    await tick();

    expect(context.speech.map((source) => source.startedAt)).toEqual([
      expect.closeTo(0.03),
      expect.closeTo(0.53),
    ]);
    expect(done).not.toHaveBeenCalled();

    context.speech.forEach((source) => source.end());
    await finished;
    expect(done).toHaveBeenCalled();
  });

  it("数据来晚了（已经播空）就重新起播，不排到过去的时间", async () => {
    const audio = controlledStream();
    const { context, player } = setup(() => Promise.resolve(audio.stream));

    player.begin();
    player.enqueue(["一。"]);
    audio.push(await wavBytes(0.1));
    await tick();
    context.currentTime = 5;
    audio.push(await wavBytes(0.1));
    await tick();

    expect(context.speech[1].startedAt).toBeCloseTo(5.03);
  });

  it("变速后时长按倍速缩短", async () => {
    const { context, player } = setup(async () => streamOf(await wavBytes(2)));

    player.setRate(2);
    player.begin();
    player.enqueue(["一。"]);
    void player.finish();
    await vi.waitFor(() => expect(context.speech.length).toBeGreaterThan(0));
    await tick();

    const total = context.speech.reduce(
      (sum, source) => sum + (source.buffer?.duration ?? 0),
      0,
    );
    expect(total).toBeGreaterThan(0.95);
    expect(total).toBeLessThan(1.1);
  });

  it("stop 会停掉已排好的声音，之后到的数据不再播放", async () => {
    const audio = controlledStream();
    const { context, player } = setup(() => Promise.resolve(audio.stream));

    player.begin();
    player.enqueue(["一。"]);
    audio.push(await wavBytes(0.5));
    await tick();
    const finished = player.finish();
    player.stop();
    audio.push(await wavBytes(0.5));
    await tick();

    await finished;
    expect(context.speech).toHaveLength(1);
    expect(context.speech[0].stopped).toBe(true);
  });

  it("合成失败时停掉声音并让 finish 报错", async () => {
    const audio = controlledStream();
    let call = 0;
    const { context, player } = setup(() =>
      ++call === 1 ? Promise.resolve(audio.stream) : Promise.reject(new Error("语音合成失败")),
    );

    player.begin();
    player.enqueue(["一。", "二。"]);
    const finished = player.finish();
    audio.push(await wavBytes(0.5));
    audio.close();

    await expect(finished).rejects.toThrow("语音合成失败");
    expect(context.speech[0].stopped).toBe(true);
  });

  it("服务没有返回任何音频时报错", async () => {
    const { player } = setup(() => Promise.resolve(streamOf()));

    player.begin();
    player.enqueue(["一。"]);
    await expect(player.finish()).rejects.toThrow("没有返回音频");
  });

  it("close 停掉声音并释放 AudioContext，之后再用会重新建一个", () => {
    const contexts: FakeContext[] = [];
    const player = new SentencePlayer(
      () => Promise.resolve(streamOf()),
      () => {
        contexts.push(new FakeContext());
        return contexts[contexts.length - 1] as unknown as AudioContext;
      },
    );

    player.prime();
    player.close();
    expect(contexts[0].close).toHaveBeenCalledTimes(1);

    player.prime();
    expect(contexts).toHaveLength(2);
  });

  it("begin 会解锁 AudioContext，并停掉上一轮", async () => {
    const audio = controlledStream();
    const { context, player } = setup(() => Promise.resolve(audio.stream));

    player.begin();
    player.enqueue(["一。"]);
    audio.push(await wavBytes(0.5));
    await tick();
    player.begin();

    expect(context.resume).toHaveBeenCalledTimes(2);
    expect(context.speech[0].stopped).toBe(true);
  });
});
