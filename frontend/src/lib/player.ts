import { encodeWav } from "./wav";

type Synthesize = (text: string, signal: AbortSignal) => Promise<Blob>;

/**
 * 逐句合成、依次播放，播放当前句时已经在合成下一句。
 *
 * 句子可以边生成边追加（`begin` → `enqueue` → `finish`），所以模型还在写答案时
 * 就能听到第一句，不用等整段回答结束。
 *
 * 整个过程复用同一个 <audio> 元素：iPad 的 Safari 只允许用户点击后第一次 play()，
 * 之后在同一个元素上换 src 继续播放才不会被拦截，所以 play() 必须在点击的同步流程里调用，
 * 并先用一段静音"解锁"元素。
 */
export class SentencePlayer {
  private readonly audio = new Audio();
  private controller: AbortController | undefined;
  private silenceUrl: string | undefined;
  private sentences: string[] = [];
  private blobs = new Map<number, Promise<Blob>>();
  private index = 0;
  /** 输入还没结束，可以继续追加句子。 */
  private open = false;
  private wake: (() => void) | undefined;
  private loop: Promise<void> | undefined;
  private onPlaying: (() => void) | undefined;

  constructor(private readonly synthesize: Synthesize) {}

  /** 开始新一轮朗读；上一轮没播完的会被停掉。 */
  begin(onPlaying?: () => void): void {
    this.stop();
    const run = new AbortController();
    this.controller = run;
    this.open = true;
    this.onPlaying = onPlaying;
    this.prime();
    this.loop = this.pump(run);
    // 错误由 finish() 交给调用方；这里先兜住，免得没人等的时候报未处理的 rejection。
    this.loop.catch(() => undefined);
  }

  /** 追加句子，可以边生成边追加。 */
  enqueue(sentences: string[]): void {
    if (!this.open || sentences.length === 0) return;
    this.sentences.push(...sentences);
    this.request(this.index + 1);
    this.wake?.();
  }

  /** 没有更多句子了；播完（或被停止）时 resolve，合成失败时 reject。 */
  finish(): Promise<void> {
    this.open = false;
    this.wake?.();
    return this.loop ?? Promise.resolve();
  }

  stop(): void {
    this.controller?.abort();
    this.audio.pause();
    this.open = false;
    this.sentences = [];
    this.blobs.clear();
    this.index = 0;
    this.wake?.();
  }

  /**
   * 用一段静音解锁播放器，必须在用户手势（点击、按键）里调用。
   * 自动朗读时没有手势，提前解锁后换 src 播放才不会被 Safari 拦截。
   */
  prime(): void {
    this.silenceUrl ??= URL.createObjectURL(encodeWav(new Float32Array(160), 16_000));
    this.audio.src = this.silenceUrl;
    this.audio.play().catch(() => undefined);
  }

  private async pump(run: AbortController): Promise<void> {
    while (!run.signal.aborted) {
      if (this.index >= this.sentences.length) {
        if (!this.open) return;
        await new Promise<void>((resolve) => {
          this.wake = resolve;
        });
        this.wake = undefined;
        continue;
      }
      const blob = await this.request(this.index);
      if (run.signal.aborted) return;
      if (!blob) return;
      this.index += 1;
      this.request(this.index + 1);
      this.onPlaying?.();
      await this.playBlob(blob, run.signal);
    }
  }

  private request(index: number): Promise<Blob> | undefined {
    if (index >= this.sentences.length) return undefined;
    let blob = this.blobs.get(index);
    if (!blob) {
      const signal = this.controller?.signal;
      if (!signal) return undefined;
      blob = this.synthesize(this.sentences[index], signal);
      blob.catch(() => undefined);
      this.blobs.set(index, blob);
    }
    return blob;
  }

  private playBlob(blob: Blob, signal: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const audio = this.audio;
      const finish = (error?: Error) => {
        URL.revokeObjectURL(url);
        audio.onended = null;
        audio.onerror = null;
        signal.removeEventListener("abort", onAbort);
        if (error) reject(error);
        else resolve();
      };
      const onAbort = () => {
        audio.pause();
        finish();
      };
      audio.onended = () => finish();
      audio.onerror = () => finish(new Error("无法播放音频"));
      signal.addEventListener("abort", onAbort, { once: true });
      audio.src = url;
      audio.play().catch((error: unknown) => {
        if (signal.aborted) return;
        const blocked = error instanceof DOMException && error.name === "NotAllowedError";
        finish(new Error(blocked ? "浏览器阻止了播放，请再点一次朗读" : "无法播放音频"));
      });
    });
  }
}
