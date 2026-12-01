const TARGET_SAMPLE_RATE = 16_000;
const MIN_DURATION_SECONDS = 0.3;

/** 16 位单声道 PCM WAV。语音识别服务对这种格式最没有兼容问题。 */
export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };

  writeText(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // 单声道
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, "data");
  view.setUint32(40, dataSize, true);

  samples.forEach((sample, index) => {
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + index * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  });
  return new Blob([buffer], { type: "audio/wav" });
}

interface PcmChunk {
  sampleRate: number;
  /** 单声道，范围 -1 到 1。 */
  samples: Float32Array;
}

interface WavFormat {
  sampleRate: number;
  channels: number;
  /** 一个采样点（所有声道）占的字节数。 */
  frameBytes: number;
  float: boolean;
}

/** data 块的长度写成这个值表示"不知道多长，一直读到结束"（流式 WAV 的常见写法）。 */
const UNKNOWN_DATA_SIZE = 0x7fff_f000;

const textAt = (bytes: Uint8Array, offset: number): string =>
  String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);

/**
 * 增量解码后端 /tts 返回的字节流：若干个首尾相连的完整 WAV 文件（每个文件自带文件头）。
 * 每次 `push` 收到多少就解出多少 PCM，不用等整个文件到齐，所以能边收边播。
 * 只支持 16 位整数和 32 位浮点 PCM；多声道取平均。
 */
export class WavStreamDecoder {
  private pending = new Uint8Array(0);
  private format: WavFormat | undefined;
  /** 当前 data 块还没读的字节数。 */
  private remaining = 0;

  push(bytes: Uint8Array): PcmChunk[] {
    const merged = new Uint8Array(this.pending.length + bytes.length);
    merged.set(this.pending);
    merged.set(bytes, this.pending.length);
    this.pending = merged;

    const chunks: PcmChunk[] = [];
    while (this.format && this.remaining > 0 ? this.readSamples(chunks) : this.readHeader()) {
      // 一直解析到数据不够为止。
    }
    return chunks;
  }

  private consume(count: number): void {
    this.pending = this.pending.subarray(count);
  }

  /** 解析一个块头（RIFF / fmt / data / 其他）；数据不够时返回 false。 */
  private readHeader(): boolean {
    const bytes = this.pending;
    if (bytes.length < 8) return false;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const id = textAt(bytes, 0);
    const size = view.getUint32(4, true);

    if (id === "RIFF") {
      if (bytes.length < 12) return false;
      if (textAt(bytes, 8) !== "WAVE") throw new Error("无法识别的音频格式");
      this.format = undefined;
      this.consume(12);
      return true;
    }
    if (this.format === undefined && id !== "fmt ") throw new Error("无法识别的音频格式");

    if (id === "data") {
      this.remaining = size >= UNKNOWN_DATA_SIZE ? Infinity : size;
      this.consume(8);
      return true;
    }

    const total = 8 + size + (size & 1);
    if (bytes.length < total) return false;
    if (id === "fmt ") this.format = this.parseFormat(view, 8, size);
    this.consume(total);
    return true;
  }

  private parseFormat(view: DataView, offset: number, size: number): WavFormat {
    if (size < 16) throw new Error("无法识别的音频格式");
    const tag = view.getUint16(offset, true);
    const channels = view.getUint16(offset + 2, true);
    const bits = view.getUint16(offset + 14, true);
    const float = tag === 3 && bits === 32;
    if (channels < 1 || !(float || (tag === 1 && bits === 16))) {
      throw new Error("不支持的音频格式，需要 16 位 PCM 的 WAV");
    }
    return {
      sampleRate: view.getUint32(offset + 4, true),
      channels,
      frameBytes: channels * (bits / 8),
      float,
    };
  }

  /** 把 data 块里已经到达的完整采样点解出来；没有可解的数据时返回 false。 */
  private readSamples(out: PcmChunk[]): boolean {
    const format = this.format;
    if (!format) return false;
    const available = Math.min(this.pending.length, this.remaining);
    const frames = Math.floor(available / format.frameBytes);
    if (frames === 0) return false;

    const bytes = this.pending;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const samples = new Float32Array(frames);
    const width = format.frameBytes / format.channels;
    for (let frame = 0; frame < frames; frame++) {
      let sum = 0;
      for (let channel = 0; channel < format.channels; channel++) {
        const offset = frame * format.frameBytes + channel * width;
        sum += format.float ? view.getFloat32(offset, true) : view.getInt16(offset, true) / 0x8000;
      }
      samples[frame] = sum / format.channels;
    }
    out.push({ sampleRate: format.sampleRate, samples });

    const used = frames * format.frameBytes;
    this.consume(used);
    this.remaining -= used;
    return true;
  }
}

/**
 * 把 MediaRecorder 的录音（Windows 上是 webm/opus，Safari 上是 mp4/aac）
 * 解码并重采样成 16 kHz 单声道 WAV，这样不依赖识别服务端能解哪些封装格式。
 */
export async function recordingToWav(recording: Blob): Promise<Blob> {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await recording.arrayBuffer());
    if (decoded.duration < MIN_DURATION_SECONDS) throw new Error("录音太短，请再说一次");

    const length = Math.ceil(decoded.duration * TARGET_SAMPLE_RATE);
    const offline = new OfflineAudioContext(1, length, TARGET_SAMPLE_RATE);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const rendered = await offline.startRendering();
    return encodeWav(rendered.getChannelData(0), TARGET_SAMPLE_RATE);
  } finally {
    void context.close();
  }
}
