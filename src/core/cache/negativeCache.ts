import { NEG_KEY, type StorageAreaLike } from '../storage';

export interface NegativeCacheOptions {
  ttlMs?: number;
  now?: () => number;
  area?: StorageAreaLike | null;
}

/**
 * Negative-miss cache for tracks that are confirmed to have no lyrics (only recorded when the APIs
 * are healthy). TTL defaults to 5 minutes; persisted to session storage so a service-worker restart
 * does not hammer the APIs.
 */
export class NegativeCache {
  private readonly memory = new Map<string, number>();
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly area: StorageAreaLike | null;

  constructor(opts: NegativeCacheOptions = {}) {
    this.ttlMs = opts.ttlMs ?? 5 * 60 * 1000;
    this.now = opts.now ?? (() => Date.now());
    this.area = opts.area ?? null;
  }

  async load(): Promise<void> {
    if (!this.area) return;
    try {
      const all = await this.area.get(NEG_KEY);
      const raw = all[NEG_KEY];
      if (raw && typeof raw === 'object') {
        const now = this.now();
        for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
          if (typeof v === 'number' && v > now) this.memory.set(k, v);
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  has(trackKey: string): boolean {
    const expires = this.memory.get(trackKey);
    if (expires === undefined) return false;
    if (this.now() >= expires) {
      this.memory.delete(trackKey);
      return false;
    }
    return true;
  }

  async set(trackKey: string): Promise<void> {
    this.memory.set(trackKey, this.now() + this.ttlMs);
    await this.persist();
  }

  async delete(trackKey: string): Promise<void> {
    if (this.memory.delete(trackKey)) await this.persist();
  }

  async clear(): Promise<void> {
    this.memory.clear();
    if (this.area) {
      try {
        await this.area.remove(NEG_KEY);
      } catch {
        // ignore
      }
    }
  }

  private async persist(): Promise<void> {
    if (!this.area) return;
    const obj: Record<string, number> = {};
    const now = this.now();
    for (const [k, v] of this.memory) {
      if (v > now) obj[k] = v;
      else this.memory.delete(k);
    }
    try {
      await this.area.set({ [NEG_KEY]: obj });
    } catch {
      // ignore
    }
  }

  size(): number {
    return this.memory.size;
  }
}
