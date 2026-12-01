import { encodeWav } from "./wav";

type Synthesize = (text: string, signal: AbortSignal) => Promise<Blob>;

/**
 * 逐句合成、依次播放，播放当前句时已经在合成下一句。
 *
 * 整个过程复用同一个 <audio> 元素：iPad 的 Safari 只允许用户点击后第一次 play()，
 * 之后在同一个元素上换 src 继续播放才不会被拦截，所以 play() 必须在点击的同步流程里调用，
 * 并先用一段静音"解锁"元素。
 */
export class SentencePlayer {
  private readonly audio = new Audio();
  private controller: AbortController | undefined;
  private silenceUrl: string | undefined;

  constructor(private readonly synthesize: Synthesize) {}

  /** 播放结束或被 stop() 打断时 resolve；合成或播放失败时 reject。 */
  async play(sentences: string[], onPlaying?: () => void): Promise<void> {
    this.stop();
    const run = new AbortController();
    this.controller = run;
    this.prime();

    const pending = new Map<number, Promise<Blob>>();
    const request = (index: number): Promise<Blob> | undefined => {
      if (index >= sentences.length) return undefined;
      let blob = pending.get(index);
      if (!blob) {
        blob = this.synthesize(sentences[index], run.signal);
        blob.catch(() => undefined);
        pending.set(index, blob);
      }
      return blob;
    };

    try {
      for (let index = 0; index < sentences.length; index++) {
        const blob = await request(index);
        if (!blob || run.signal.aborted) return;
        request(index + 1);
        onPlaying?.();
        await this.playBlob(blob, run.signal);
      }
    } catch (error) {
      if (run.signal.aborted) return;
      throw error;
    } finally {
      if (this.controller === run) this.controller = undefined;
    }
  }

  stop(): void {
    this.controller?.abort();
    this.audio.pause();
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
