import { TimeStretcher } from "./stretch";
import { WavStreamDecoder } from "./wav";

type Synthesize = (text: string, signal: AbortSignal) => Promise<ReadableStream<Uint8Array>>;

/** 数据没来得及接上、需要重新起播时，往后留一点余量，免得刚排上就已经过期。 */
const RESTART_DELAY_SECONDS = 0.03;

/**
 * 逐句合成、边收边播。后端对每一句返回流式音频，收到多少就解码多少，
 * 用 Web Audio 按时间轴首尾相接地排队，所以一句话还没合成完就能听到开头，
 * 句与句之间也没有间隙。
 *
 * 句子可以边生成边追加（`begin` → `enqueue` → `finish`），模型还在写答案时
 * 就能听到第一句。变速用 WSOLA，音高不变。
 *
 * iPad 的 Safari 只在用户手势里才放行声音，所以要在点击的同步流程里调用 `prime()`
 * 解锁同一个 AudioContext，之后自动朗读就不会被拦截。
 */
export class SentencePlayer {
  private context: AudioContext | undefined;
  private rate = 1;
  private controller: AbortController | undefined;
  private sentences: string[] = [];
  /** 输入还没结束，可以继续追加句子。 */
  private open = false;
  private wake: (() => void) | undefined;
  private loop: Promise<void> | undefined;
  private onPlaying: (() => void) | undefined;
  /** 已经排进时间轴、还没播完的片段。 */
  private readonly sources = new Set<AudioBufferSourceNode>();
  /** 下一个片段接在上一个后面开始的时刻（AudioContext 的时钟）。 */
  private nextTime = 0;
  private idle: (() => void) | undefined;

  constructor(
    private readonly synthesize: Synthesize,
    private readonly createContext: () => AudioContext = () => new AudioContext(),
  ) {}

  /** 开始新一轮朗读；上一轮没播完的会被停掉。 */
  begin(onPlaying?: () => void): void {
    this.stop();
    const run = new AbortController();
    this.controller = run;
    this.open = true;
    this.onPlaying = onPlaying;
    this.prime();
    this.loop = this.pump(run.signal);
    // 错误由 finish() 交给调用方；这里先兜住，免得没人等的时候报未处理的 rejection。
    this.loop.catch(() => undefined);
  }

  /** 追加句子，可以边生成边追加。 */
  enqueue(sentences: string[]): void {
    if (!this.open || sentences.length === 0) return;
    this.sentences.push(...sentences);
    this.wake?.();
  }

  /** 没有更多句子了；播完（或被停止）时 resolve，合成或解码失败时 reject。 */
  finish(): Promise<void> {
    this.open = false;
    this.wake?.();
    return this.loop ?? Promise.resolve();
  }

  stop(): void {
    this.controller?.abort();
    this.open = false;
    this.sentences = [];
    for (const source of this.sources) source.stop();
    this.sources.clear();
    this.nextTime = 0;
    this.wake?.();
    this.idle?.();
  }

  /** 停止并释放 AudioContext：浏览器限制同时存在的数量，不用了就要还。再次使用时会重新建。 */
  close(): void {
    this.stop();
    this.context?.close().catch(() => undefined);
    this.context = undefined;
  }

  /** 变速，1 为原速；对之后开始合成的句子生效。 */
  setRate(rate: number): void {
    this.rate = rate > 0 ? rate : 1;
  }

  /** 解锁播放器，必须在用户手势（点击、按键）里调用。 */
  prime(): void {
    const context = this.audio();
    context.resume().catch(() => undefined);
    // Safari 要真的"播放"过一次才放行，一个采样点的静音就够了。
    const source = context.createBufferSource();
    source.buffer = context.createBuffer(1, 1, context.sampleRate);
    source.connect(context.destination);
    source.start();
  }

  private audio(): AudioContext {
    this.context ??= this.createContext();
    return this.context;
  }

  private async pump(signal: AbortSignal): Promise<void> {
    try {
      for (let index = 0; ; index++) {
        const sentence = await this.take(index, signal);
        if (sentence === undefined) break;
        await this.speak(sentence, signal);
      }
      // 句子都已经排好了，等最后一段播完。
      while (this.sources.size > 0 && !signal.aborted) {
        await new Promise<void>((resolve) => {
          this.idle = resolve;
        });
      }
    } catch (error) {
      if (signal.aborted) return;
      // 一句失败，后面的句子也接不上了：整轮停掉，错误交给调用方提示。
      this.stop();
      throw error;
    }
  }

  /** 取第 `index` 句；输入结束或被停止时返回 undefined。 */
  private async take(index: number, signal: AbortSignal): Promise<string | undefined> {
    while (index >= this.sentences.length) {
      if (!this.open || signal.aborted) return undefined;
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
    return signal.aborted ? undefined : this.sentences[index];
  }

  private async speak(text: string, signal: AbortSignal): Promise<void> {
    const reader = (await this.synthesize(text, signal)).getReader();
    const decoder = new WavStreamDecoder();
    const rate = this.rate;
    let stretcher: TimeStretcher | undefined;
    let sampleRate = 0;
    let heard = false;

    const play = (samples: Float32Array) => {
      if (samples.length === 0) return;
      heard = true;
      this.schedule(samples, sampleRate);
    };

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done || signal.aborted) break;
        for (const chunk of decoder.push(value)) {
          sampleRate = chunk.sampleRate;
          if (rate === 1) {
            play(chunk.samples);
          } else {
            stretcher ??= new TimeStretcher(sampleRate, rate);
            play(stretcher.push(chunk.samples));
          }
        }
      }
      if (stretcher && !signal.aborted) play(stretcher.flush());
    } finally {
      reader.cancel().catch(() => undefined);
    }
    if (!heard && !signal.aborted) throw new Error("语音合成没有返回音频");
  }

  private schedule(samples: Float32Array, sampleRate: number): void {
    const context = this.audio();
    const buffer = context.createBuffer(1, samples.length, sampleRate);
    buffer.getChannelData(0).set(samples);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);

    const startAt =
      this.nextTime > context.currentTime
        ? this.nextTime
        : context.currentTime + RESTART_DELAY_SECONDS;
    source.start(startAt);
    this.nextTime = startAt + buffer.duration;

    this.sources.add(source);
    source.onended = () => {
      this.sources.delete(source);
      this.idle?.();
    };
    this.onPlaying?.();
    this.onPlaying = undefined;
  }
}
