import { ensureOk } from "./api";
import { backendFetch, getConfig } from "./backend";

const MAX_ASSETS = 50;

interface Entry {
  url: Promise<string>;
  refs: number;
  /** 已经建好 blob 地址；还在取的不能被换出去。 */
  resolved?: string;
}

/**
 * 题库图片要带访问令牌才取得到，`<img>` 带不了请求头，所以取成 blob 再显示。
 * 正在显示的（有引用）不会被换出，其余按最近使用淘汰并 revoke。
 */
export class AssetCache {
  private entries = new Map<string, Entry>();

  constructor(
    private load: (path: string) => Promise<Blob>,
    private limit = MAX_ASSETS,
    private create: (blob: Blob) => string = (blob) => URL.createObjectURL(blob),
    private revoke: (url: string) => void = (url) => URL.revokeObjectURL(url),
  ) {}

  acquire(path: string): Promise<string> {
    let entry = this.entries.get(path);
    if (entry) {
      this.entries.delete(path);
    } else {
      const created: Entry = { refs: 0, url: Promise.resolve("") };
      created.url = this.load(path).then(
        (blob) => (created.resolved = this.create(blob)),
        (error: unknown) => {
          if (this.entries.get(path) === created) this.entries.delete(path);
          throw error;
        },
      );
      entry = created;
    }
    entry.refs += 1;
    this.entries.set(path, entry);
    this.trim();
    return entry.url;
  }

  release(path: string): void {
    const entry = this.entries.get(path);
    if (!entry) return;
    entry.refs -= 1;
    this.trim();
  }

  get size(): number {
    return this.entries.size;
  }

  private trim(): void {
    for (const [path, entry] of this.entries) {
      if (this.entries.size <= this.limit) return;
      if (entry.refs > 0 || entry.resolved === undefined) continue;
      this.entries.delete(path);
      this.revoke(entry.resolved);
    }
  }
}

const request = backendFetch(getConfig);

export const bankAssets = new AssetCache(async (path) =>
  (await ensureOk(await request(`/bank/assets/${path}`))).blob(),
);
