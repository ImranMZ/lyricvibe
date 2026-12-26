import { describe, expect, it } from 'vitest';
import { NegativeCache } from '../../src/core/cache/negativeCache';
import { NEG_KEY } from '../../src/core/storage';
import { memoryArea } from './fakes';

describe('NegativeCache', () => {
  it('records a miss and expires it after the TTL (default 5 minutes)', async () => {
    let t = 10_000;
    const cache = new NegativeCache({ now: () => t });
    expect(cache.has('a|b')).toBe(false);
    await cache.set('a|b');
    expect(cache.has('a|b')).toBe(true);
    expect(cache.size()).toBe(1);
    t += 5 * 60 * 1000 - 1;
    expect(cache.has('a|b')).toBe(true);
    t += 1;
    expect(cache.has('a|b')).toBe(false);
    expect(cache.size()).toBe(0);
  });

  it('supports a custom TTL', async () => {
    let t = 0;
    const cache = new NegativeCache({ ttlMs: 500, now: () => t });
    await cache.set('x');
    expect(cache.has('x')).toBe(true);
    t = 500;
    expect(cache.has('x')).toBe(false);
  });

  it('persists entries to session storage and reloads live ones', async () => {
    const t = 1000;
    const area = memoryArea();
    const writer = new NegativeCache({ area, now: () => t });
    await writer.set('a|b');
    expect(area.data[NEG_KEY]).toEqual({ 'a|b': 1000 + 5 * 60 * 1000 });

    const reader = new NegativeCache({ area, now: () => t });
    await reader.load();
    expect(reader.has('a|b')).toBe(true);
  });

  it('drops expired persisted entries on load', async () => {
    const t = 1000;
    const area = memoryArea({
      [NEG_KEY]: { stale: 500, alive: 999_999, weird: 'nope', nan: Number.NaN },
    });
    const cache = new NegativeCache({ area, now: () => t });
    await cache.load();
    expect(cache.has('stale')).toBe(false);
    expect(cache.has('alive')).toBe(true);
    expect(cache.size()).toBe(1);
  });

  it('delete removes one entry and persists', async () => {
    const area = memoryArea();
    const cache = new NegativeCache({ area });
    await cache.set('a');
    await cache.set('b');
    await cache.delete('a');
    expect(cache.has('a')).toBe(false);
    expect(Object.keys(area.data[NEG_KEY] as Record<string, number>)).toEqual(['b']);
    await cache.delete('missing');
    expect(Object.keys(area.data[NEG_KEY] as Record<string, number>)).toEqual(['b']);
  });

  it('clear empties memory and removes the storage key', async () => {
    const area = memoryArea();
    const cache = new NegativeCache({ area });
    await cache.set('a');
    await cache.clear();
    expect(cache.size()).toBe(0);
    expect(area.data[NEG_KEY]).toBeUndefined();
  });

  it('tolerates missing or broken storage areas', async () => {
    const noArea = new NegativeCache();
    await noArea.load();
    await noArea.set('a');
    expect(noArea.has('a')).toBe(true);
    await noArea.delete('a');
    await noArea.clear();
    expect(noArea.size()).toBe(0);

    const broken = {
      async get(): Promise<Record<string, unknown>> {
        throw new Error('fail');
      },
      async set(): Promise<void> {
        throw new Error('fail');
      },
      async remove(): Promise<void> {
        throw new Error('fail');
      },
    };
    const cache = new NegativeCache({ area: broken });
    await expect(cache.load()).resolves.toBeUndefined();
    await expect(cache.set('a')).resolves.toBeUndefined();
    expect(cache.has('a')).toBe(true);
    await expect(cache.delete('a')).resolves.toBeUndefined();
    await expect(cache.clear()).resolves.toBeUndefined();
  });
});
