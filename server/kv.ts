/**
 * The little storage surface everything else uses. Blobs has no transactions, so shared
 * state is only ever appended under a fresh key or claimed with `setIfNew`; a key that is
 * overwritten has exactly one writer (the job or sitting that owns it).
 */
export interface KV {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
  /** Writes only if the key doesn't exist yet. Returns whether this call wrote it. */
  setIfNew(key: string, value: unknown): Promise<boolean>;
  list(prefix: string): Promise<string[]>;
  delete(key: string): Promise<void>;
}

export class MemoryKV implements KV {
  private data = new Map<string, string>();

  async get<T>(key: string) {
    const v = this.data.get(key);
    return v === undefined ? null : (JSON.parse(v) as T);
  }
  async set(key: string, value: unknown) {
    this.data.set(key, JSON.stringify(value));
  }
  async setIfNew(key: string, value: unknown) {
    if (this.data.has(key)) return false;
    this.data.set(key, JSON.stringify(value));
    return true;
  }
  async list(prefix: string) {
    return [...this.data.keys()].filter((k) => k.startsWith(prefix)).sort();
  }
  async delete(key: string) {
    this.data.delete(key);
  }
}

type BlobStore = {
  get(key: string, opts: { type: "json" }): Promise<unknown>;
  setJSON(key: string, value: unknown, opts?: { onlyIfNew?: boolean }): Promise<{ modified: boolean } | void>;
  list(opts: { prefix: string }): Promise<{ blobs: { key: string }[] }>;
  delete(key: string): Promise<void>;
};

export class BlobsKV implements KV {
  private s: BlobStore;

  constructor(store: BlobStore) {
    this.s = store;
  }

  /** Opens a store; pass siteID/token only from local scripts. */
  static async open(name: string, auth?: { siteID: string; token: string }): Promise<BlobsKV> {
    const { getStore } = await import("@netlify/blobs");
    const store = auth ? getStore({ name, consistency: "strong", ...auth }) : getStore({ name, consistency: "strong" });
    return new BlobsKV(store as unknown as BlobStore);
  }

  async get<T>(key: string) {
    return ((await this.s.get(key, { type: "json" })) as T | null) ?? null;
  }
  async set(key: string, value: unknown) {
    await this.s.setJSON(key, value);
  }
  async setIfNew(key: string, value: unknown) {
    const r = await this.s.setJSON(key, value, { onlyIfNew: true });
    return Boolean(r && r.modified);
  }
  async list(prefix: string) {
    const { blobs } = await this.s.list({ prefix });
    return blobs.map((b) => b.key).sort();
  }
  async delete(key: string) {
    await this.s.delete(key);
  }
}
