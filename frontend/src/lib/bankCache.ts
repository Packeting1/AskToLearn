/**
 * 题库只读数据的进程内缓存。
 *
 * 题库是导入后就不动的，切页签、重开抽屉、再点同一道题都没必要重新问后端：
 * 同一个 key 在 `TTL_MS` 内直接返回上次的结果，正在取的同一个 key 也只发一次请求。
 * 只放只读接口（试卷、考点、题目、统计）；作答、批改、考试、搜索都不进这里。
 */
import { getConfig } from "./backend";

/** 题库数据多久算旧。题库只有在重新导入时才变，短时间内的重复请求全是白跑。 */
export const TTL_MS = 5 * 60 * 1000;

interface Entry {
  /** 上次成功取到的值；过期之后还留着，`peek` 拿它兜底。 */
  value?: unknown;
  /** 上次成功的时间，0 表示还没成功过。 */
  at: number;
  /** 正在飞的请求，同 key 的调用共享它。 */
  pending?: Promise<unknown>;
}

export class ReadCache {
  private entries = new Map<string, Entry>();

  constructor(
    private ttl: number = TTL_MS,
    private now: () => number = () => Date.now(),
  ) {}

  /** 命中（没过期或正在取）就直接给，否则用 `load` 取一次并记下来。失败不缓存。 */
  get<T>(key: string, load: () => Promise<T>): Promise<T> {
    const entry = this.entries.get(key);
    if (entry?.pending) return entry.pending as Promise<T>;
    if (entry && this.now() - entry.at < this.ttl) return Promise.resolve(entry.value as T);
    const pending = load().then(
      (value) => {
        this.entries.set(key, { value, at: this.now() });
        return value;
      },
      (error: unknown) => {
        // 失败只撤掉 pending：旧值留着给 `peek`，但下一次调用会重新取，不会卡在坏结果上。
        if (entry) this.entries.set(key, { value: entry.value, at: entry.at });
        else this.entries.delete(key);
        throw error;
      },
    );
    this.entries.set(key, { value: entry?.value, at: entry?.at ?? 0, pending });
    return pending;
  }

  /** 上一次成功取到的值，不管过没过期；没成功过就是 undefined。 */
  peek<T>(key: string): T | undefined {
    return this.entries.get(key)?.value as T | undefined;
  }

  /** 换后端地址、题库重新导入之后手动清掉。 */
  clear(): void {
    this.entries.clear();
  }

  delete(key: string): boolean {
    return this.entries.delete(key);
  }

  get size(): number {
    return this.entries.size;
  }
}

/** 整个应用共用一份：打开面板、绘制出来的各处请求都落在同一批 key 上。 */
export const bankCache = new ReadCache();

/**
 * 带缓存的读请求。`signal` 只有调用方在意：请求本身是共享的，不会因为某个组件卸载就取消，
 * 结果到了才发现已取消就抛 AbortError，和直接取消请求的效果一样。
 */
/** 缓存 key 带上当前后端：换服务器 / 换令牌后不会把另一套题库的数据串过来。 */
export function scopedKey(baseUrl: string, token: string, key: string): string {
  return `${baseUrl}\n${token}\n${key}`;
}

export async function cachedRead<T>(
  key: string,
  load: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  // 令牌只进内存里的 key，不写日志、不进存储。
  const { baseUrl, token } = getConfig();
  const value = await bankCache.get(scopedKey(baseUrl, token, key), load);
  if (signal?.aborted) throw new DOMException("请求已取消", "AbortError");
  return value;
}
