import { plain, type EqFilter, type Repo, type StoredFile } from './repo';

/**
 * In-memory repository for automated tests and the local test mode
 * (`npm run dev:local`). It is never used by the normal or production build,
 * which always persists to Firebase.
 */
export class LocalRepo implements Repo {
  readonly kind = 'local' as const;
  private data = new Map<string, Map<string, Record<string, unknown>>>();
  private files = new Map<string, Blob>();

  constructor(private readonly persistKey?: string) {
    if (persistKey && typeof localStorage !== 'undefined') {
      try {
        const saved = localStorage.getItem(persistKey);
        if (saved) {
          const parsed = JSON.parse(saved) as Record<string, Record<string, Record<string, unknown>>>;
          for (const [col, docs] of Object.entries(parsed)) this.data.set(col, new Map(Object.entries(docs)));
        }
      } catch {
        /* start empty */
      }
    }
  }

  private col(name: string): Map<string, Record<string, unknown>> {
    let c = this.data.get(name);
    if (!c) {
      c = new Map();
      this.data.set(name, c);
    }
    return c;
  }

  private persist(): void {
    if (!this.persistKey || typeof localStorage === 'undefined') return;
    const out: Record<string, Record<string, unknown>> = {};
    for (const [col, docs] of this.data) out[col] = Object.fromEntries(docs);
    try {
      localStorage.setItem(this.persistKey, JSON.stringify(out));
    } catch {
      /* quota exceeded: keep in memory only */
    }
  }

  async get<T>(col: string, id: string): Promise<T | null> {
    const d = this.col(col).get(id);
    return d ? (plain(d) as T) : null;
  }

  async set(col: string, id: string, data: object): Promise<void> {
    this.col(col).set(id, plain(data) as Record<string, unknown>);
    this.persist();
  }

  async insert(col: string, id: string, data: object, opts?: { serverTime?: boolean }): Promise<void> {
    const payload = plain(data) as Record<string, unknown>;
    if (opts?.serverTime) payload.serverTime = new Date().toISOString();
    this.col(col).set(id, payload);
    this.persist();
  }

  async update(col: string, id: string, patch: object): Promise<void> {
    const existing = this.col(col).get(id);
    if (!existing) throw new Error(`No document ${col}/${id}`);
    this.col(col).set(id, { ...existing, ...(plain(patch) as Record<string, unknown>) });
    this.persist();
  }

  async createIfAbsent(col: string, id: string, data: object): Promise<boolean> {
    if (this.col(col).has(id)) return false;
    await this.set(col, id, data);
    return true;
  }

  async whereEq<T>(col: string, filters: EqFilter[]): Promise<T[]> {
    return [...this.col(col).values()]
      .filter((d) => filters.every(([f, v]) => d[f] === v))
      .map((d) => plain(d) as T);
  }

  async all<T>(col: string): Promise<T[]> {
    return [...this.col(col).values()].map((d) => plain(d) as T);
  }

  async recent<T>(col: string, orderField: string, max: number): Promise<T[]> {
    return [...this.col(col).values()]
      .sort((a, b) => String(b[orderField] ?? '').localeCompare(String(a[orderField] ?? '')))
      .slice(0, max)
      .map((d) => plain(d) as T);
  }

  async setMany(col: string, items: { id: string; data: object }[]): Promise<void> {
    for (const item of items) this.col(col).set(item.id, plain(item.data) as Record<string, unknown>);
    this.persist();
  }

  async appendToArray(col: string, id: string, field: string, item: object, extra?: object): Promise<void> {
    const existing = this.col(col).get(id);
    if (!existing) throw new Error(`No document ${col}/${id}`);
    const list = Array.isArray(existing[field]) ? (existing[field] as unknown[]) : [];
    this.col(col).set(id, { ...existing, [field]: [...list, plain(item)], ...(extra ? plain(extra) : {}) });
    this.persist();
  }

  async putFile(path: string, data: Blob, _contentType?: string): Promise<StoredFile> {
    this.files.set(path, data);
    const url =
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof window !== 'undefined'
        ? URL.createObjectURL(data)
        : `local-file://${path}`;
    return { path, url };
  }
}
