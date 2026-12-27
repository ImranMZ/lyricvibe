import { describe, expect, it, vi } from 'vitest';
import {
  entryToPayload,
  getLyricsForTrack,
  type OrchestratorDeps,
} from '../../src/background/orchestrator';
import { CircuitBreaker } from '../../src/background/health';
import { clearInflight, type FetchLike } from '../../src/background/providers/apiFetch';
import { LyricsCache, type CacheEntry } from '../../src/core/cache/lyricsCache';
import { NegativeCache } from '../../src/core/cache/negativeCache';
import { emptyHints, type TrackHints } from '../../src/core/track/hints';
import { CACHE_PREFIX } from '../../src/core/storage';
import { memoryArea } from './fakes';

const SYNCED = '[00:01.00]Hello world\n[00:04.50]Second line';
const PLAIN = 'Hello world\nSecond line';
const LONG_PLAIN = 'First line of the song is here\nSecond line of the song is here';
const YRC =
  '[1000,2000](1000,400,0)Hello (1500,500,0)world\n[4500,1500](4500,600,0)Second (5200,700,0)line';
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

function response(data: unknown, status = 200): Awaited<ReturnType<FetchLike>> {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  };
}

function searchBody(
  ids: number[] = [1874585362],
  song: { name?: string; artist?: string; album?: string; dt?: number } = {},
): Record<string, unknown> {
  return {
    code: 200,
    result: {
      songs: ids.map((id) => ({
        id,
        name: song.name ?? 'My Song',
        ar: [{ name: song.artist ?? 'The Band' }],
        al: { name: song.album ?? 'Album' },
        dt: song.dt ?? 200_000,
      })),
    },
  };
}

function lyricBody(fields: { lrc?: string; yrc?: string }): Record<string, unknown> {
  const body: Record<string, unknown> = { code: 200 };
  if (fields.lrc !== undefined) body.lrc = { lyric: fields.lrc };
  if (fields.yrc !== undefined) body.yrc = { lyric: fields.yrc };
  return body;
}

function makeDeps(
  fetchImpl: FetchLike,
  opts: { detectTimeoutMs?: number; neteaseBreaker?: CircuitBreaker } = {},
) {
  const local = memoryArea();
  const session = memoryArea();
  const negArea = memoryArea();
  const now = (): number => 5000;
  const deps: OrchestratorDeps = {
    cache: new LyricsCache({ local, session, now }),
    negative: new NegativeCache({ area: negArea, now }),
    breakers: {
      netease: opts.neteaseBreaker ?? new CircuitBreaker({ name: 'netease', threshold: 5 }),
    },
    fetchImpl,
    now,
    detectTimeoutMs: opts.detectTimeoutMs,
  };
  return { deps, local, session, negArea };
}

function makeEntry(overrides: Partial<CacheEntry> = {}): CacheEntry {
  return {
    trackKey: KEY,
    title: 'My Song',
    artist: 'The Band',
    album: 'Album',
    provider: 'NetEase',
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
        provider: 'NetEase',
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

  it('reports explicit word timing for enhanced LRC and YRC synced lyrics', () => {
    const enhanced = '[00:01.00]<00:01.00>Hello <00:01.50>world\n[00:04.00]Second line';
    const payload = entryToPayload(makeEntry({ rawSynced: enhanced }));
    expect(payload.track.synced).toBe(true);
    expect(payload.track.hasWordTiming).toBe(true);
    expect(payload.rawSynced).toBe(enhanced);

    const yrc = entryToPayload(makeEntry({ rawSynced: YRC }));
    expect(yrc.track.synced).toBe(true);
    expect(yrc.track.hasWordTiming).toBe(true);

    const plainTimingLoss = entryToPayload(makeEntry({ rawSynced: enhanced, synced: false }));
    expect(plainTimingLoss.track.synced).toBe(false);
    expect(plainTimingLoss.track.hasWordTiming).toBe(false);
  });
});

describe('getLyricsForTrack - NetEase success', () => {
  it('resolves synced lyrics from NetEase, writes the cache and serves later calls from cache', async () => {
    const fetchImpl = vi.fn<FetchLike>(async (url) => {
      if (url.includes('music.163.com/api/cloudsearch/pc')) return response(searchBody());
      if (url.includes('music.163.com/api/song/lyric/v1')) {
        return response(
          lyricBody({ lrc: '[00:00.000] \u4f5c\u8bcd : The Band\n[00:01.00]Hello world\n[00:04.50]Second line' }),
        );
      }
      throw new Error(`unexpected url ${url}`);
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
          provider: 'NetEase',
          hasWordTiming: false,
          synced: true,
        },
        rawSynced: SYNCED,
        rawPlain: '',
        fetchedAt: 5000,
      },
    });
    // Only NetEase hosts are contacted; the removed LRCLIB / lyrics.ovh hosts never are.
    const urls = fetchImpl.mock.calls.map(([url]) => url);
    expect(urls.every((u) => u.startsWith('https://music.163.com/'))).toBe(true);
    expect(urls.some((u) => u.includes('lrclib') || u.includes('lyrics.ovh'))).toBe(false);
    // The lyric request asks for YRC word timing as well.
    const lyricUrl = urls.find((u) => u.includes('/api/song/lyric/v1'));
    expect(lyricUrl).toBeDefined();
    const lyricParams = new URL(lyricUrl!).searchParams;
    expect(lyricParams.get('yv')).toBe('1');
    expect(lyricParams.get('lv')).toBe('1');

    const entry = await deps.cache.get(KEY);
    expect(entry).toMatchObject({
      trackKey: KEY,
      title: 'My Song',
      artist: 'The Band',
      album: 'Album',
      provider: 'NetEase',
      synced: true,
      rawSynced: SYNCED,
      rawPlain: '',
      cachedAt: 5000,
    });
    expect(local.data[CACHE_PREFIX + KEY]).toBeDefined();
    expect(deps.negative.has(KEY)).toBe(false);

    const callsBefore = fetchImpl.mock.calls.length;
    const cachedOut = await getLyricsForTrack(makeHints(), deps);
    expect(cachedOut.ok).toBe(true);
    expect(fetchImpl.mock.calls.length).toBe(callsBefore);
  });

  it('prefers word-level YRC lyrics when they cover the LRC lines', async () => {
    const fetchImpl: FetchLike = async (url) => {
      if (url.includes('/api/cloudsearch/pc')) return response(searchBody());
      if (url.includes('/api/song/lyric/v1')) return response(lyricBody({ lrc: SYNCED, yrc: YRC }));
      return response({}, 404);
    };
    const { deps } = makeDeps(fetchImpl);

    const out = await getLyricsForTrack(makeHints(), deps);
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.payload.rawSynced).toBe(YRC);
      expect(out.payload.track.synced).toBe(true);
      expect(out.payload.track.hasWordTiming).toBe(true);
    }
    // The cached raw text keeps the YRC so cached payloads report word timing too.
    const cached = await getLyricsForTrack(makeHints(), deps);
    expect(cached.ok).toBe(true);
    if (cached.ok) expect(cached.payload.track.hasWordTiming).toBe(true);
  });

  it('stores plain NetEase lyrics when no timed lyrics are available', async () => {
    const fetchImpl: FetchLike = async (url) => {
      if (url.includes('/api/cloudsearch/pc')) return response(searchBody());
      if (url.includes('/api/song/lyric/v1')) return response(lyricBody({ lrc: LONG_PLAIN }));
      return response({}, 404);
    };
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
          provider: 'NetEase',
          hasWordTiming: false,
          synced: false,
        },
        rawSynced: '',
        rawPlain: LONG_PLAIN,
        fetchedAt: 5000,
      },
    });
    expect(await deps.cache.get(KEY)).toMatchObject({
      provider: 'NetEase',
      synced: false,
      rawSynced: '',
      rawPlain: LONG_PLAIN,
    });
    expect(deps.negative.has(KEY)).toBe(false);
  });
});

describe('getLyricsForTrack - misses and negative caching', () => {
  it('negative-caches a healthy miss so automatic retries do not refetch, while force does', async () => {
    const fetchImpl = vi.fn<FetchLike>(async (url) => {
      if (url.includes('/api/cloudsearch/pc')) return response({ code: 200, result: { songs: [] } });
      return response({}, 404);
    });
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

describe('getLyricsForTrack - degraded NetEase circuit', () => {
  it('serves a fuzzy cache rescue without touching the network when NetEase is degraded', async () => {
    const breaker = new CircuitBreaker({ name: 'netease', threshold: 1 });
    breaker.recordFailure('SERVER');
    expect(breaker.degraded).toBe(true);
    const fetchImpl = vi.fn<FetchLike>(async () => {
      throw new Error('must not fetch while degraded and cached');
    });
    const { deps } = makeDeps(fetchImpl, { neteaseBreaker: breaker });
    await deps.cache.set({
      trackKey: KEY,
      title: 'Cached Title',
      artist: 'The Band',
      album: 'Album',
      provider: 'NetEase',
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
          provider: 'NetEase',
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
    const breaker = new CircuitBreaker({ name: 'netease', threshold: 1 });
    breaker.recordFailure('RATE_LIMITED');
    const fetchImpl = vi.fn<FetchLike>(async () => response({}));
    const { deps } = makeDeps(fetchImpl, { neteaseBreaker: breaker });

    expect(await getLyricsForTrack(makeHints(), deps)).toEqual({
      ok: false,
      kind: 'api',
      code: 'SERVER',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(deps.negative.has(KEY)).toBe(false);
  });

  it('reports a NetEase API error when the request fails and records it on the breaker', async () => {
    const breaker = new CircuitBreaker({ name: 'netease', threshold: 5 });
    const fetchImpl = vi.fn<FetchLike>(async () => response({}, 503));
    const { deps } = makeDeps(fetchImpl, { neteaseBreaker: breaker });

    expect(await getLyricsForTrack(makeHints(), deps)).toEqual({
      ok: false,
      kind: 'api',
      code: 'SERVER',
    });
    expect(breaker.failureScore).toBeGreaterThan(0);
    expect(deps.negative.has(KEY)).toBe(false);
  });

  it('reports a NetEase API error when the lyric endpoint returns a non-200 code', async () => {
    const fetchImpl: FetchLike = async (url) => {
      if (url.includes('/api/cloudsearch/pc')) return response(searchBody());
      if (url.includes('/api/song/lyric/v1')) return response({ code: 500 });
      return response({}, 404);
    };
    const { deps } = makeDeps(fetchImpl);
    expect(await getLyricsForTrack(makeHints(), deps)).toEqual({
      ok: false,
      kind: 'api',
      code: 'SERVER',
    });
    expect(deps.negative.has(KEY)).toBe(false);
  });
});

describe('getLyricsForTrack - detect deadline', () => {
  it('returns api TIMEOUT when the detection deadline elapses during fetches', async () => {
    clearInflight();
    const fetchImpl: FetchLike = () =>
      new Promise((_resolve, reject) => {
        setTimeout(() => reject(new TypeError('socket closed')), 40);
      });
    const { deps } = makeDeps(fetchImpl, { detectTimeoutMs: 10 });

    const out = await getLyricsForTrack(makeHints(), deps);
    expect(out).toEqual({ ok: false, kind: 'api', code: 'TIMEOUT' });
    // Let the stub requests settle so their fetch timers are cleared.
    await new Promise((resolve) => setTimeout(resolve, 55));
    clearInflight();
  });
});
