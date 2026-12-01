/**
 * 变速不变调（WSOLA）：把语音按 `rate` 倍速处理，音高不变。
 *
 * Web Audio 的 playbackRate 会连音高一起改，2 倍速听起来像"唱片加速"。
 * 这里把输入切成 50% 重叠的汉宁窗帧，帧与帧之间按 `rate` 的步长在输入上前进，
 * 再在步长附近挑一个和上一帧自然衔接得最好的位置（波形相关性最大），
 * 重叠相加后输出。同样的输入分多少次 `push` 都得到同样的输出，所以可以边收边处理。
 */
export class TimeStretcher {
  /** 每帧输出的采样数，窗长是它的两倍。 */
  private readonly hop: number;
  /** 在名义位置前后各搜索多少采样，至少要覆盖一个基音周期。 */
  private readonly radius: number;
  private readonly taper: Float32Array;

  private input = new Float32Array(0);
  /** input[0] 在整段输入里的位置。 */
  private base = 0;
  private total = 0;
  /** 下一帧的名义起点（整段输入里的位置）。 */
  private nominal = 0;
  /** 上一帧实际取的起点。 */
  private last: number | undefined;
  /** 上一帧加窗后的后半段，等着和下一帧的前半段叠加。 */
  private tail: Float32Array;

  constructor(
    sampleRate: number,
    private readonly rate: number,
  ) {
    this.hop = Math.round(sampleRate * 0.015);
    this.radius = Math.round(sampleRate * 0.012);
    this.tail = new Float32Array(this.hop);
    this.taper = new Float32Array(this.hop * 2);
    for (let i = 0; i < this.taper.length; i++) {
      this.taper[i] = 0.5 - 0.5 * Math.cos((Math.PI * i) / this.hop);
    }
  }

  push(samples: Float32Array): Float32Array {
    const merged = new Float32Array(this.input.length + samples.length);
    merged.set(this.input);
    merged.set(samples, this.input.length);
    this.input = merged;
    this.total += samples.length;
    return this.run(false);
  }

  /** 输入结束：把剩下的都处理完（末尾补静音），并回到初始状态。 */
  flush(): Float32Array {
    const padded = new Float32Array(this.input.length + this.hop * 2 + this.radius);
    padded.set(this.input);
    this.input = padded;
    const rest = this.run(true);
    const out = new Float32Array(rest.length + this.tail.length);
    out.set(rest);
    out.set(this.tail, rest.length);

    this.input = new Float32Array(0);
    this.base = this.total = this.nominal = 0;
    this.last = undefined;
    this.tail = new Float32Array(this.hop);
    return out;
  }

  private run(ending: boolean): Float32Array {
    const { hop, radius, taper } = this;
    const frames: Float32Array[] = [];

    for (;;) {
      const center = Math.round(this.nominal);
      const available = this.base + this.input.length;
      // 要看到搜索范围的最右端加一整个窗；结束时只处理还在真实输入里的帧。
      if (ending ? center >= this.total : center + radius + hop * 2 > available) break;

      const start = this.last === undefined ? 0 : this.bestStart(center);
      const frame = new Float32Array(hop);
      for (let i = 0; i < hop; i++) {
        const at = start - this.base + i;
        frame[i] = this.tail[i] + taper[i] * this.input[at];
        this.tail[i] = taper[hop + i] * this.input[at + hop];
      }
      frames.push(frame);
      this.last = start;
      this.nominal += hop * this.rate;
      this.drop(Math.min(start + hop, Math.round(this.nominal) - radius));
    }

    const out = new Float32Array(frames.length * hop);
    frames.forEach((frame, index) => out.set(frame, index * hop));
    return out;
  }

  /** 在 center 附近找一个起点，使这一帧的前半段最接近上一帧"自然往下走"的后半段。 */
  private bestStart(center: number): number {
    const { hop, radius } = this;
    const last = this.last ?? 0;
    const reference = last + hop - this.base;
    const from = Math.max(center - radius, this.base);
    let best = from;
    let bestScore = -Infinity;
    for (let candidate = from; candidate <= center + radius; candidate++) {
      const offset = candidate - this.base;
      let dot = 0;
      let energy = 1e-9;
      for (let i = 0; i < hop; i++) {
        const sample = this.input[offset + i];
        dot += sample * this.input[reference + i];
        energy += sample * sample;
      }
      const score = dot / Math.sqrt(energy);
      if (score > bestScore) {
        bestScore = score;
        best = candidate;
      }
    }
    return best;
  }

  /** 丢掉位置 `until` 之前不会再用到的输入。 */
  private drop(until: number): void {
    const count = until - this.base;
    if (count <= 0) return;
    this.input = this.input.subarray(count);
    this.base = until;
  }
}
