import { describe, expect, it, vi } from 'vitest';
import {
  entryToPayload,
  getLyricsForTrack,
  type OrchestratorDeps,
} from '../../src/background/orchestrator';
import { CircuitBreaker } from '../../src/background/health';
import { LyricsCache, type CacheEntry } from '../../src/core/cache/lyricsCache';
import { NegativeCache } from '../../src/core/cache/negativeCache';
import { emptyHints, type TrackHints } from '../../src/core/track/hints';
import type { FetchLike } from '../../src/background/providers/apiFetch';
import { CACHE_PREFIX } from '../../src/core/storage';
import { memoryArea } from './fakes';

const SYNCED = '[00:01.00]Hello world\n[00:04.50]Second line';
const PLAIN = 'Hello world\nSecond line';
const LONG_PLAIN = 'First line of the song is here\nSecond line of the song is here';
const KEY = 'the band|my song';

function makeHints(overrides: Partial<TrackHints> = {}): TrackHints {
  return {
    ...emptyHints(),
    url: 'https://example.com/song',
    host: 'example.com',
    pageTitle: 'The Band - My Song',
    title: 'My Song',
    artist: 'The Band',
    album: 'Album',
    durationMs: 200_000,
    source: 'dom',
    trackKey: KEY,
    ...overrides,
  };
}

function lrclibRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 1,
    trackName: 'My Song',
    artistName: 'The Band',
    albumName: 'Album',
    duration: 200,
    instrumental: false,
    syncedLyrics: SYNCED,
    plainLyrics: PLAIN,
    ...overrides,
  };
}

function response(data: unknown, status = 200): Awaited<ReturnType<FetchLike>> {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  };
}

function makeDeps(
  fetchImpl: FetchLike,
  opts: {
    detectTimeoutMs?: number;
    lrclibBreaker?: CircuitBreaker;
    neteaseBreaker?: CircuitBreaker;
    neteaseEnabled?: boolean;
  } = {},
) {
  const local = memoryArea();
  const session = memoryArea();
  const negArea = memoryArea();
  const now = (): number => 5000;
  const deps: OrchestratorDeps = {
    cache: new LyricsCache({ local, session, now }),
    negative: new NegativeCache({ area: negArea, now }),
    breakers: {
      lrclib: opts.lrclibBreaker ?? new CircuitBreaker({ name: 'lrclib', threshold: 5 }),
      ovh: new CircuitBreaker({ name: 'ovh', threshold: 5 }),
      netease: opts.neteaseBreaker ?? new CircuitBreaker({ name: 'netease', threshold: 5 }),
    },
    fetchImpl,
    now,
    detectTimeoutMs: opts.detectTimeoutMs,
    // Legacy scenarios exercise LRCLIB -> lyrics.ovh with the optional third source off.
    neteaseEnabled: opts.neteaseEnabled ?? false,
  };
  return { deps, local, session, negArea };
}

function makeEntry(overrides: Partial<CacheEntry> = {}): CacheEntry {
  return {
    trackKey: KEY,
    title: 'My Song',
    artist: 'The Band',
    album: 'Album',
    provider: 'LRCLIB',
    synced: true,
    rawSynced: SYNCED,
    rawPlain: PLAIN,
    cachedAt: 1234,
    lastAccessAt: 1234,
    ...overrides,
  };
}

describe('entryToPayload', () => {
  it('marks an entry synced only when the flag, synced text and parsed timestamps agree', () => {
    const synced = entryToPayload(makeEntry());
    expect(synced).toEqual({
      track: {
        title: 'My Song',
        artist: 'The Band',
        album: 'Album',
        durationMs: 0,
        trackKey: KEY,
        provider: 'LRCLIB',
        hasWordTiming: false,
        synced: true,
      },
      rawSynced: SYNCED,
      rawPlain: PLAIN,
      fetchedAt: 1234,
    });

    expect(entryToPayload(makeEntry({ synced: false })).track.synced).toBe(false);
    expect(entryToPayload(makeEntry({ rawSynced: '' })).track.synced).toBe(false);
    expect(entryToPayload(makeEntry({ rawSynced: 'No timestamps here' })).track.synced).toBe(false);
    expect(
      entryToPayload(makeEntry({ synced: false, rawSynced: '', rawPlain: SYNCED })).track.synced,
    ).toBe(false);
  });

  it('reports explicit word timing only for synced enhanced LRC', () => {
    const enhanced = '[00:01.00]<00:01.00>Hello <00:01.50>world\n[00:04.00]Second line';
    const payload = entryToPayload(makeEntry({ rawSynced: enhanced }));
    expect(payload.track.synced).toBe(true);
    expect(payload.track.hasWordTiming).toBe(true);
    expect(payload.rawSynced).toBe(enhanced);

    const plainTimingLoss = entryToPayload(makeEntry({ rawSynced: enhanced, synced: false }));
    expect(plainTimingLoss.track.synced).toBe(false);
    expect(plainTimingLoss.track.hasWordTiming).toBe(false);
  });
});

describe('getLyricsForTrack - LRCLIB success', () => {
  it('resolves synced lyrics, writes the cache and serves later calls from cache', async () => {
    const fetchImpl = vi.fn<FetchLike>(async (url) => {
      if (url.includes('lrclib.net')) return response(lrclibRecord());
      return response({}, 404);
    });
    const { deps, local } = makeDeps(fetchImpl);

    const out = await getLyricsForTrack(makeHints(), deps);
    expect(out).toEqual({
      ok: true,
      payload: {
        track: {
          title: 'My Song',
          artist: 'The Band',
          album: 'Album',
          durationMs: 200_000,
          trackKey: KEY,
          provider: 'LRCLIB',
          hasWordTiming: false,
          synced: true,
        },
        rawSynced: SYNCED,
        rawPlain: PLAIN,
        fetchedAt: 5000,
      },
    });
    expect(fetchImpl.mock.calls.every(([url]) => url.includes('lrclib.net'))).toBe(true);

    const entry = await deps.cache.get(KEY);
    expect(entry).toMatchObject({
      trackKey: KEY,
      title: 'My Song',
      artist: 'The Band',
      album: 'Album',
      provider: 'LRCLIB',
      synced: true,
      rawSynced: SYNCED,
      rawPlain: PLAIN,
      cachedAt: 5000,
    });
    expect(local.data[CACHE_PREFIX + KEY]).toBeDefined();
    expect(deps.negative.has(KEY)).toBe(false);

    const callsBefore = fetchImpl.mock.calls.length;
    const cachedOut = await getLyricsForTrack(makeHints(), deps);
    expect(cachedOut.ok).toBe(true);
    expect(fetchImpl.mock.calls.length).toBe(callsBefore);
  });
});

describe('getLyricsForTrack - lyrics.ovh fallback', () => {
  it('falls back to lyrics.ovh plain lyrics when LRCLIB finds nothing', async () => {
    const fetchImpl = vi.fn<FetchLike>(async (url) => {
      if (url.includes('api.lyrics.ovh')) return response({ lyrics: LONG_PLAIN });
      return response({}, 404);
    });
    const { deps } = makeDeps(fetchImpl);

    const out = await getLyricsForTrack(makeHints(), deps);
    expect(out).toEqual({
      ok: true,
      payload: {
        track: {
          title: 'My Song',
          artist: 'The Band',
          album: 'Album',
          durationMs: 200_000,
          trackKey: KEY,
          provider: 'lyrics.ovh',
          hasWordTiming: false,
          synced: false,
        },
        rawSynced: '',
        rawPlain: LONG_PLAIN,
        fetchedAt: 5000,
      },
    });
    const ovhCalls = fetchImpl.mock.calls.filter(([url]) => url.includes('api.lyrics.ovh'));
    const lrclibCalls = fetchImpl.mock.calls.filter(([url]) => url.includes('lrclib.net'));
    expect(ovhCalls.length).toBeGreaterThanOrEqual(1);
    expect(lrclibCalls.length).toBeGreaterThanOrEqual(1);
    expect(await deps.cache.get(KEY)).toMatchObject({
      provider: 'lyrics.ovh',
      synced: false,
      rawSynced: '',
      rawPlain: LONG_PLAIN,
    });
    expect(deps.negative.has(KEY)).toBe(false);
  });

  it('recovers from a fallback miss with a negative-cache entry that blocks automatic retries', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () => response({}, 404));
    const { deps } = makeDeps(fetchImpl);

    expect(await getLyricsForTrack(makeHints(), deps)).toEqual({ ok: false, kind: 'not-found' });
    const callsAfterMiss = fetchImpl.mock.calls.length;
    expect(callsAfterMiss).toBeGreaterThan(0);
    expect(deps.negative.has(KEY)).toBe(true);

    expect(await getLyricsForTrack(makeHints(), deps)).toEqual({ ok: false, kind: 'not-found' });
    expect(fetchImpl.mock.calls.length).toBe(callsAfterMiss);

    expect(await getLyricsForTrack(makeHints(), deps, { force: true })).toEqual({
      ok: false,
      kind: 'not-found',
    });
    expect(fetchImpl.mock.calls.length).toBeGreaterThan(callsAfterMiss);
    expect(deps.negative.has(KEY)).toBe(true);
  });
});

describe('getLyricsForTrack - degraded LRCLIB circuit', () => {
  it('serves a fuzzy cache rescue without touching the network when LRCLIB is degraded', async () => {
    const breaker = new CircuitBreaker({ name: 'lrclib', threshold: 1 });
    breaker.recordFailure('SERVER');
    expect(breaker.degraded).toBe(true);
    const fetchImpl = vi.fn<FetchLike>(async () => {
      throw new Error('must not fetch while degraded and cached');
    });
    const { deps } = makeDeps(fetchImpl, { lrclibBreaker: breaker });
    await deps.cache.set({
      trackKey: KEY,
      title: 'Cached Title',
      artist: 'The Band',
      album: 'Album',
      provider: 'LRCLIB',
      synced: true,
      rawSynced: SYNCED,
      rawPlain: PLAIN,
    });

    const hints = makeHints({
      title: 'My Song (Extended)',
      pageTitle: 'The Band - My Song (Extended)',
      trackKey: 'the band|my song extended',
    });
    const out = await getLyricsForTrack(hints, deps);
    expect(out).toEqual({
      ok: true,
      payload: {
        track: {
          title: 'Cached Title',
          artist: 'The Band',
          album: 'Album',
          durationMs: 0,
          trackKey: KEY,
          provider: 'LRCLIB',
          hasWordTiming: false,
          synced: true,
        },
        rawSynced: SYNCED,
        rawPlain: PLAIN,
        fetchedAt: 5000,
      },
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(deps.negative.has('the band|my song extended')).toBe(false);
  });

  it('returns api SERVER without fetching when degraded and no fuzzy entry exists', async () => {
    const breaker = new CircuitBreaker({ name: 'lrclib', threshold: 1 });
    breaker.recordFailure('RATE_LIMITED');
    const fetchImpl = vi.fn<FetchLike>(async () => response({}));
    const { deps } = makeDeps(fetchImpl, { lrclibBreaker: breaker });

    expect(await getLyricsForTrack(makeHints(), deps)).toEqual({
      ok: false,
      kind: 'api',
      code: 'SERVER',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(deps.negative.has(KEY)).toBe(false);
  });
});

describe('getLyricsForTrack - detect deadline and empty input', () => {
  it('returns api TIMEOUT when the detection deadline elapses during fetches', async () => {
    const fetchImpl: FetchLike = () =>
      new Promise((_resolve, reject) => {
        setTimeout(() => reject(new TypeError('socket closed')), 40);
      });
    const { deps } = makeDeps(fetchImpl, { detectTimeoutMs: 10 });

    const out = await getLyricsForTrack(makeHints(), deps);
    expect(out).toEqual({ ok: false, kind: 'api', code: 'TIMEOUT' });
    // Let the stub requests settle so their fetch timers are cleared.
    await new Promise((resolve) => setTimeout(resolve, 55));
  });

  it('returns not-found immediately when no clean title can be derived', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () => response({}));
    const { deps } = makeDeps(fetchImpl);
    const hints = makeHints({
      title: '',
      artist: '',
      pageTitle: '',
      album: '',
      trackKey: '',
      url: 'https://example.com/',
    });
    expect(await getLyricsForTrack(hints, deps)).toEqual({ ok: false, kind: 'not-found' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await deps.cache.list()).toEqual([]);
    expect(deps.negative.size()).toBe(0);
  });
});

describe('getLyricsForTrack - NetEase third source', () => {
  const NETEASE_LRC =
    '[00:00.000] 作词 : The Band\n[00:01.00]Hello world\n[00:04.50]Second line';

  function neteaseSearch(id = 1874585362): Record<string, unknown> {
    return {
      code: 200,
      result: {
        songs: [
          {
            id,
            name: 'My Song',
            artists: [{ name: 'The Band' }],
            album: { name: 'Album' },
            duration: 200_000,
          },
        ],
      },
    };
  }

  function neteaseLyric(lrc: string): Record<string, unknown> {
    return { code: 200, lrc: { lyric: lrc } };
  }

  it('uses NetEase between LRCLIB and lyrics.ovh, caches it, and serves the cache next time', async () => {
    const fetchImpl = vi.fn<FetchLike>(async (url) => {
      if (url.includes('lrclib.net')) return response({}, 404);
      if (url.includes('music.163.com/api/cloudsearch/pc')) return response(neteaseSearch());
      if (url.includes('music.163.com/api/song/lyric')) return response(neteaseLyric(NETEASE_LRC));
      return response({}, 404);
    });
    const { deps, local } = makeDeps(fetchImpl, { neteaseEnabled: true });

    const out = await getLyricsForTrack(makeHints(), deps);
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.payload.track).toMatchObject({
        title: 'My Song',
        artist: 'The Band',
        album: 'Album',
        trackKey: KEY,
        provider: 'NetEase',
        synced: true,
      });
      // The credit line is stripped before the payload is built.
      expect(out.payload.rawSynced).toBe('[00:01.00]Hello world\n[00:04.50]Second line');
      expect(out.payload.rawPlain).toBe('');
    }
    expect(fetchImpl.mock.calls.some(([url]) => url.includes('api.lyrics.ovh'))).toBe(false);
    expect(await deps.cache.get(KEY)).toMatchObject({
      provider: 'NetEase',
      synced: true,
      rawSynced: '[00:01.00]Hello world\n[00:04.50]Second line',
      rawPlain: '',
      cachedAt: 5000,
    });
    expect(local.data[CACHE_PREFIX + KEY]).toBeDefined();
    expect(deps.negative.has(KEY)).toBe(false);

    const callsBefore = fetchImpl.mock.calls.length;
    const again = await getLyricsForTrack(makeHints(), deps);
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.payload.track.provider).toBe('NetEase');
    expect(fetchImpl.mock.calls.length).toBe(callsBefore);
  });

  it('skips NetEase entirely when the setting is disabled', async () => {
    const fetchImpl = vi.fn<FetchLike>(async (url) => {
      if (url.includes('api.lyrics.ovh')) return response({ lyrics: LONG_PLAIN });
      return response({}, 404);
    });
    const { deps } = makeDeps(fetchImpl, { neteaseEnabled: false });

    const out = await getLyricsForTrack(makeHints(), deps);
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.payload.track.provider).toBe('lyrics.ovh');
    expect(fetchImpl.mock.calls.some(([url]) => url.includes('music.163.com'))).toBe(false);
  });

  it('falls through to lyrics.ovh when NetEase has no usable lyrics', async () => {
    const fetchImpl = vi.fn<FetchLike>(async (url) => {
      if (url.includes('music.163.com/api/cloudsearch/pc')) return response(neteaseSearch());
      if (url.includes('music.163.com/api/song/lyric')) return response(neteaseLyric(''));
      if (url.includes('api.lyrics.ovh')) return response({ lyrics: LONG_PLAIN });
      return response({}, 404);
    });
    const { deps } = makeDeps(fetchImpl, { neteaseEnabled: true });

    const out = await getLyricsForTrack(makeHints(), deps);
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.payload.track.provider).toBe('lyrics.ovh');
    expect(fetchImpl.mock.calls.some(([url]) => url.includes('music.163.com'))).toBe(true);
  });

  it('skips a degraded NetEase circuit and still resolves via lyrics.ovh', async () => {
    const breaker = new CircuitBreaker({ name: 'netease', threshold: 1 });
    breaker.recordFailure('SERVER');
    expect(breaker.degraded).toBe(true);
    const fetchImpl = vi.fn<FetchLike>(async (url) => {
      if (url.includes('api.lyrics.ovh')) return response({ lyrics: LONG_PLAIN });
      return response({}, 404);
    });
    const { deps } = makeDeps(fetchImpl, { neteaseEnabled: true, neteaseBreaker: breaker });

    const out = await getLyricsForTrack(makeHints(), deps);
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.payload.track.provider).toBe('lyrics.ovh');
    expect(fetchImpl.mock.calls.some(([url]) => url.includes('music.163.com'))).toBe(false);
  });

  it('reports a NetEase API error when every source fails and records it on the breaker', async () => {
    const breaker = new CircuitBreaker({ name: 'netease', threshold: 5 });
    const fetchImpl = vi.fn<FetchLike>(async (url) => {
      if (url.includes('music.163.com')) return response({}, 503);
      return response({}, 404);
    });
    const { deps } = makeDeps(fetchImpl, { neteaseEnabled: true, neteaseBreaker: breaker });

    expect(await getLyricsForTrack(makeHints(), deps)).toEqual({
      ok: false,
      kind: 'api',
      code: 'SERVER',
    });
    expect(breaker.failureScore).toBeGreaterThan(0);
    expect(deps.negative.has(KEY)).toBe(false);
  });
});
