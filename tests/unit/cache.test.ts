import { describe, expect, it } from 'vitest';
import {
  LyricsCache,
  type CacheEntry,
  type CacheEntryInput,
} from '../../src/core/cache/lyricsCache';
import { memoryArea } from './fakes';
import { CACHE_PREFIX } from '../../src/core/storage';

const longPlain = 'word '.repeat(80).trim();

function input(trackKey: string, extra: Partial<CacheEntryInput> = {}): CacheEntryInput {
  return {
    trackKey,
    title: `Title ${trackKey}`,
    artist: `Artist ${trackKey}`,
    album: 'Album',
    provider: 'NetEase',
    synced: true,
    rawSynced: '[00:01.00]line\n[00:04.00]line two',
    rawPlain: longPlain,
    ...extra,
  };
}

describe('LyricsCache - memory tier', () => {
  it('stores and retrieves entries with memory-only configuration', async () => {
    let t = 1000;
    const cache = new LyricsCache({ now: () => t });
    const entry = await cache.set(input('artist|song'));
    expect(entry).toMatchObject({
      trackKey: 'artist|song',
      title: 'Title artist|song',
      cachedAt: 1000,
      lastAccessAt: 1000,
    });
    t = 2000;
    const got = await cache.get('artist|song');
    expect(got).not.toBeNull();
    expect(got!.lastAccessAt).toBe(2000);
    expect(cache.memorySize()).toBe(1);
  });

  it('returns null for misses and rejects oversized entries', async () => {
    const cache = new LyricsCache({ maxEntryBytes: 100 });
    expect(await cache.get('nope')).toBeNull();
    expect(await cache.set(input('big', { rawPlain: 'x'.repeat(500) }))).toBeNull();
    expect(cache.memorySize()).toBe(0);
  });

  it('lists entries sorted by most recently cached with byte sizes', async () => {
    let t = 100;
    const cache = new LyricsCache({ now: () => t });
    await cache.set(input('a|one'));
    t = 200;
    await cache.set(input('b|two'));
    t = 300;
    const list = await cache.list();
    expect(list.map((e) => e.trackKey)).toEqual(['b|two', 'a|one']);
    expect(list[0].bytes).toBeGreaterThan(0);
    expect(list[0]).toMatchObject({ title: 'Title b|two', artist: 'Artist b|two', provider: 'NetEase', synced: true });
  });

  it('deletes and clears entries', async () => {
    const cache = new LyricsCache();
    await cache.set(input('a|one'));
    await cache.set(input('b|two'));
    await cache.delete('a|one');
    expect(await cache.get('a|one')).toBeNull();
    expect(cache.memorySize()).toBe(1);
    await cache.clear();
    expect(cache.memorySize()).toBe(0);
    expect(await cache.list()).toEqual([]);
  });

  it('prunes least-recently-accessed entries beyond maxEntries', async () => {
    let t = 0;
    const local = memoryArea();
    const cache = new LyricsCache({ local, now: () => (t += 10), maxEntries: 2 });
    await cache.set(input('a|one'));
    await cache.set(input('b|two'));
    // refresh 'a|one' so 'b|two' is oldest
    await cache.get('a|one');
    await cache.set(input('c|three'));
    expect(cache.memorySize()).toBe(2);
    expect(await cache.get('b|two')).toBeNull();
    expect(Object.keys(local.data).sort()).toEqual([`${CACHE_PREFIX}a|one`, `${CACHE_PREFIX}c|three`]);
  });
});

describe('LyricsCache - session and local tiers', () => {
  it('promotes entries from session storage into memory', async () => {
    const session = memoryArea();
    const local = memoryArea();
    const writer = new LyricsCache({ local, session });
    await writer.set(input('a|one'));

    const reader = new LyricsCache({ local, session });
    const got = await reader.get('a|one');
    expect(got?.title).toBe('Title a|one');
    expect(reader.memorySize()).toBe(1);
  });

  it('falls back to local storage and back-fills session storage', async () => {
    const local = memoryArea();
    const session = memoryArea();
    const writer = new LyricsCache({ local });
    await writer.set(input('a|one'));
    expect(session.data).toEqual({});

    const reader = new LyricsCache({ local, session });
    const got = await reader.get('a|one');
    expect(got?.trackKey).toBe('a|one');
    expect(session.data[`${CACHE_PREFIX}a|one`]).toMatchObject({ trackKey: 'a|one' });
  });

  it('parses defensively from storage', async () => {
    const local = memoryArea({
      [`${CACHE_PREFIX}bad|entry`]: { trackKey: '' },
      [`${CACHE_PREFIX}no-text|entry`]: { trackKey: 'no-text|entry' },
      [`${CACHE_PREFIX}minimal|entry`]: { trackKey: 'minimal|entry', rawPlain: 'hello', provider: 'other' },
    });
    const cache = new LyricsCache({ local });
    expect(await cache.get('bad|entry')).toBeNull();
    expect(await cache.get('no-text|entry')).toBeNull();
    const minimal = await cache.get('minimal|entry');
    expect(minimal).toMatchObject({
      trackKey: 'minimal|entry',
      provider: 'NetEase',
      synced: false,
      rawSynced: '',
      rawPlain: 'hello',
      cachedAt: 0,
    });
    expect(minimal!.lastAccessAt).toBeGreaterThan(0);
  });

  it('lists entries across memory, session and local without duplicates', async () => {
    const local = memoryArea();
    const session = memoryArea();
    const cache = new LyricsCache({ local, session });
    await cache.set(input('a|one'));
    // New instance sees only storage entries
    const reader = new LyricsCache({ local, session });
    await reader.set(input('b|two'));
    const list = await reader.list();
    expect(list.map((e) => e.trackKey).sort()).toEqual(['a|one', 'b|two']);
  });

  it('delete and clear remove entries from all tiers', async () => {
    const local = memoryArea();
    const session = memoryArea();
    const cache = new LyricsCache({ local, session });
    await cache.set(input('a|one'));
    await cache.set(input('b|two'));
    await cache.delete('a|one');
    expect(local.data[`${CACHE_PREFIX}a|one`]).toBeUndefined();
    expect(session.data[`${CACHE_PREFIX}a|one`]).toBeUndefined();
    expect(local.data[`${CACHE_PREFIX}b|two`]).toBeDefined();

    await cache.clear();
    expect(local.data).toEqual({});
    expect(session.data).toEqual({});
    expect(cache.memorySize()).toBe(0);
  });

  it('survives storage areas that throw', async () => {
    const broken = {
      async get(): Promise<Record<string, unknown>> {
        throw new Error('nope');
      },
      async set(): Promise<void> {
        throw new Error('quota');
      },
      async remove(): Promise<void> {
        throw new Error('nope');
      },
    };
    const cache = new LyricsCache({ local: broken, session: broken });
    const entry = await cache.set(input('a|one'));
    expect(entry?.trackKey).toBe('a|one');
    expect((await cache.get('a|one'))?.trackKey).toBe('a|one');
    expect(await cache.get('missing|entry')).toBeNull();
    await expect(cache.clear()).resolves.toBeUndefined();
  });
});

describe('LyricsCache - fuzzy rescue', () => {
  async function seeded(): Promise<LyricsCache> {
    let t = 0;
    const cache = new LyricsCache({ now: () => (t += 100) });
    await cache.set(input('the band|great song'));
    await cache.set(input('other|different'));
    return cache;
  }

  it('returns an exact match first', async () => {
    const cache = await seeded();
    const got = await cache.fuzzyGet('the band|great song');
    expect(got?.trackKey).toBe('the band|great song');
  });

  it('rescues a title variant when the artist matches', async () => {
    const cache = await seeded();
    expect((await cache.fuzzyGet('the band|great song remastered'))?.trackKey).toBe('the band|great song');
    expect((await cache.fuzzyGet('the band|great'))?.trackKey).toBe('the band|great song');
  });

  it('will not rescue across a conflicting artist', async () => {
    const cache = await seeded();
    expect(await cache.fuzzyGet('someone else|great song')).toBeNull();
  });

  it('rejects empty or too-short title fragments', async () => {
    const cache = await seeded();
    expect(await cache.fuzzyGet('the band|ab')).toBeNull();
    expect(await cache.fuzzyGet('the band|')).toBeNull();
  });

  it('ignores unrelated cached titles', async () => {
    const cache = await seeded();
    expect(await cache.fuzzyGet('the band|nothing alike')).toBeNull();
  });

  it('prefers the most recently cached match', async () => {
    let t = 0;
    const cache = new LyricsCache({ now: () => (t += 100) });
    await cache.set(input('artist|love song', { cachedAt: 100 }));
    await cache.set(input('artist|love song live', { cachedAt: 500 }));
    const got = await cache.fuzzyGet('artist|love song live acoustic');
    expect(got).not.toBeNull();
    expect(got!.cachedAt).toBe(500);
  });
});

describe('LyricsCache - mutation semantics', () => {
  it('returns entries whose shape matches CacheEntry', async () => {
    const cache = new LyricsCache();
    const e: CacheEntry | null = await cache.set(input('x|y'));
    const keys = Object.keys(e!).sort();
    expect(keys).toEqual(
      ['album', 'artist', 'cachedAt', 'lastAccessAt', 'provider', 'rawPlain', 'rawSynced', 'synced', 'title', 'trackKey'].sort(),
    );
  });
});
