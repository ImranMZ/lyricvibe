import type { LyricsProvider } from '../lyrics/model';
import type { CacheSummary } from '../messaging';
import { CACHE_PREFIX, type StorageAreaLike } from '../storage';

const PROVIDERS: readonly LyricsProvider[] = ['LRCLIB', 'lyrics.ovh', 'NetEase'];

export function parseProvider(v: unknown): LyricsProvider {
  return typeof v === 'string' && (PROVIDERS as readonly string[]).includes(v) ? (v as LyricsProvider) : 'LRCLIB';
}

export interface CacheEntry {
  trackKey: string;
  title: string;
  artist: string;
  album: string;
  provider: LyricsProvider;
  synced: boolean;
  rawSynced: string;
  rawPlain: string;
  cachedAt: number;
  lastAccessAt: number;
}

export interface CacheEntryInput {
  trackKey: string;
  title: string;
  artist: string;
  album: string;
  provider: LyricsProvider;
  synced: boolean;
  rawSynced: string;
  rawPlain: string;
  cachedAt?: number;
  lastAccessAt?: number;
}

export interface LyricsCacheOptions {
  local?: StorageAreaLike | null;
  session?: StorageAreaLike | null;
  now?: () => number;
  maxEntries?: number;
  maxEntryBytes?: number;
}

const keyFor = (trackKey: string) => CACHE_PREFIX + trackKey;

function byteLength(s: string): number {
  try {
    return new TextEncoder().encode(s).length;
  } catch {
    return s.length * 2;
  }
}

function parseEntry(v: unknown, trackKey: string): CacheEntry | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  if (typeof r.rawSynced !== 'string' && typeof r.rawPlain !== 'string') return null;
  if (typeof r.trackKey !== 'string' || !r.trackKey) return null;
  const provider = parseProvider(r.provider);
  const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
  return {
    trackKey: r.trackKey || trackKey,
    title: typeof r.title === 'string' ? r.title : '',
    artist: typeof r.artist === 'string' ? r.artist : '',
    album: typeof r.album === 'string' ? r.album : '',
    provider,
    synced: r.synced === true,
    rawSynced: typeof r.rawSynced === 'string' ? r.rawSynced : '',
    rawPlain: typeof r.rawPlain === 'string' ? r.rawPlain : '',
    cachedAt: num(r.cachedAt, 0),
    lastAccessAt: num(r.lastAccessAt, num(r.cachedAt, 0)),
  };
}

async function safeGet(area: StorageAreaLike, key: string | null): Promise<Record<string, unknown>> {
  try {
    return await area.get(key);
  } catch {
    return {};
  }
}

async function safeSet(area: StorageAreaLike, items: Record<string, unknown>): Promise<void> {
  try {
    await area.set(items);
  } catch {
    // quota or storage errors must never break lyric display
  }
}

async function safeRemove(area: StorageAreaLike, keys: string | string[]): Promise<void> {
  try {
    await area.remove(keys);
  } catch {
    // ignore
  }
}

/**
 * Three-tier lyrics cache: in-memory -> chrome.storage.session (tier 2) -> chrome.storage.local
 * (persistent LRU, max 500 entries). Entries are plain data; callers must never mutate them.
 */
export class LyricsCache {
  private readonly memory = new Map<string, CacheEntry>();
  private readonly local: StorageAreaLike | null;
  private readonly session: StorageAreaLike | null;
  private readonly now: () => number;
  private readonly maxEntries: number;
  private readonly maxEntryBytes: number;

  constructor(opts: LyricsCacheOptions = {}) {
    this.local = opts.local ?? null;
    this.session = opts.session ?? null;
    this.now = opts.now ?? (() => Date.now());
    this.maxEntries = opts.maxEntries ?? 500;
    this.maxEntryBytes = opts.maxEntryBytes ?? 250_000;
  }

  async get(trackKey: string): Promise<CacheEntry | null> {
    let entry = this.memory.get(trackKey) ?? null;
    const key = keyFor(trackKey);
    if (!entry && this.session) {
      const all = await safeGet(this.session, key);
      entry = parseEntry(all[key], trackKey);
      if (entry) this.memory.set(trackKey, entry);
    }
    if (!entry && this.local) {
      const all = await safeGet(this.local, key);
      entry = parseEntry(all[key], trackKey);
      if (entry) {
        this.memory.set(trackKey, entry);
        if (this.session) await safeSet(this.session, { [key]: entry });
      }
    }
    if (entry) {
      entry.lastAccessAt = this.now();
      this.memory.set(trackKey, entry);
    }
    return entry;
  }

  async set(input: CacheEntryInput): Promise<CacheEntry | null> {
    const now = this.now();
    const entry: CacheEntry = {
      ...input,
      cachedAt: input.cachedAt ?? now,
      lastAccessAt: input.lastAccessAt ?? now,
    };
    const bytes = byteLength(JSON.stringify(entry));
    if (bytes > this.maxEntryBytes) return null;
    this.memory.set(entry.trackKey, entry);
    const key = keyFor(entry.trackKey);
    if (this.session) await safeSet(this.session, { [key]: entry });
    if (this.local) await safeSet(this.local, { [key]: entry });
    await this.prune();
    return entry;
  }

  private async prune(): Promise<void> {
    if (this.memory.size <= this.maxEntries) return;
    const sorted = Array.from(this.memory.values()).sort((a, b) => a.lastAccessAt - b.lastAccessAt);
    const evict = sorted.slice(0, this.memory.size - this.maxEntries).map((e) => e.trackKey);
    for (const tk of evict) {
      this.memory.delete(tk);
      if (this.local) await safeRemove(this.local, keyFor(tk));
      if (this.session) await safeRemove(this.session, keyFor(tk));
    }
  }

  async listEntries(): Promise<CacheEntry[]> {
    const map = new Map<string, CacheEntry>();
    for (const [k, e] of this.memory) map.set(k, e);
    const collect = async (area: StorageAreaLike | null) => {
      if (!area) return;
      const all = await safeGet(area, null);
      for (const [k, v] of Object.entries(all)) {
        if (!k.startsWith(CACHE_PREFIX)) continue;
        const e = parseEntry(v, k.slice(CACHE_PREFIX.length));
        if (e && !map.has(e.trackKey)) map.set(e.trackKey, e);
      }
    };
    await collect(this.session);
    await collect(this.local);
    return Array.from(map.values());
  }

  /**
   * Outage rescue: when the exact track is not cached, accept a cached entry whose normalised
   * title matches (and artist matches or is unspecified).
   */
  async fuzzyGet(trackKey: string): Promise<CacheEntry | null> {
    const exact = await this.get(trackKey);
    if (exact) return exact;
    const [artist = '', title = ''] = trackKey.split('|').map((s) => s.trim());
    if (title.length < 3) return null;
    let best: CacheEntry | null = null;
    for (const e of await this.listEntries()) {
      const [ea = '', et = ''] = e.trackKey.split('|').map((s) => s.trim());
      if (!et) continue;
      const titleMatch = et === title || et.includes(title) || title.includes(et);
      const artistMatch = !artist || !ea || ea === artist || ea.includes(artist) || artist.includes(ea);
      if (titleMatch && artistMatch) {
        if (!best || e.cachedAt > best.cachedAt) best = e;
      }
    }
    if (best) this.memory.set(best.trackKey, best);
    return best;
  }

  async list(): Promise<CacheSummary[]> {
    const entries = await this.listEntries();
    return entries
      .sort((a, b) => b.cachedAt - a.cachedAt)
      .map((e) => ({
        trackKey: e.trackKey,
        title: e.title,
        artist: e.artist,
        provider: e.provider,
        synced: e.synced,
        cachedAt: e.cachedAt,
        bytes: byteLength(JSON.stringify(e)),
      }));
  }

  async delete(trackKey: string): Promise<void> {
    this.memory.delete(trackKey);
    if (this.local) await safeRemove(this.local, keyFor(trackKey));
    if (this.session) await safeRemove(this.session, keyFor(trackKey));
  }

  async clear(): Promise<void> {
    const all = await this.listEntries();
    const keys = all.map((e) => keyFor(e.trackKey));
    this.memory.clear();
    if (keys.length > 0) {
      if (this.local) await safeRemove(this.local, keys);
      if (this.session) await safeRemove(this.session, keys);
    }
  }

  memorySize(): number {
    return this.memory.size;
  }
}
