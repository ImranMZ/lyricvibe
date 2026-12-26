import { describe, expect, it, vi } from 'vitest';
import type { TrackInfo } from '../../src/core/lyrics/model';
import { CircuitBreaker } from '../../src/background/health';
import { buildQueries } from '../../src/background/providers/queries';
import {
  MATCH_THRESHOLD,
  pickBestCandidate,
  scoreCandidate,
} from '../../src/background/providers/scoring';
import { fetchFromLrclib } from '../../src/background/providers/lrclib';
import { fetchFromLyricsOvh, cleanOvhLyrics } from '../../src/background/providers/lyricsOvh';
import {
  cleanNeteaseLyrics,
  fetchFromNetease,
  parseNeteaseSearch,
} from '../../src/background/providers/netease';
import type { FetchLike } from '../../src/background/providers/apiFetch';

function jsonResponse(data: unknown, status = 200): Awaited<ReturnType<FetchLike>> {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  };
}

function makeTrack(overrides: Partial<TrackInfo> = {}): TrackInfo {
  return {
    title: 'My Song (Official Video)',
    artist: 'The Band',
    album: 'Album',
    durationMs: 200_000,
    cleanTitle: 'My Song',
    cleanArtist: 'The Band',
    trackKey: 'the band|my song',
    ...overrides,
  };
}

const SYNCED = '[00:01.00]Hello world\n[00:04.50]Second line';
const PLAIN = 'Hello world\nSecond line';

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

describe('buildQueries', () => {
  it('orders queries from most to least specific and dedupes case-insensitively', () => {
    const track = makeTrack({ cleanArtist: 'Artist A & Artist B', cleanTitle: 'Song' });
    expect(buildQueries(track, 'raw query', 'Page Title')).toEqual([
      'Artist A & Artist B Song',
      'Song Artist A & Artist B',
      'Artist A Song',
      'Song',
      'raw query',
      'Page Title',
    ]);
  });

  it('falls back to raw artist/title fields and dedupes repeated queries', () => {
    const track = makeTrack({ artist: 'The Band', title: 'My Song', cleanArtist: '', cleanTitle: '' });
    expect(buildQueries(track, '  the band   my song ', 'The Band My Song')).toEqual([
      'The Band My Song',
      'My Song The Band',
      'My Song',
    ]);
  });

  it('omits empty and duplicate fields and keeps at most six entries', () => {
    const noTitle = makeTrack({ artist: '', title: '', cleanArtist: '', cleanTitle: '' });
    expect(buildQueries(noTitle, 'a', 'b')).toEqual(['a', 'b']);
    expect(buildQueries(noTitle)).toEqual([]);

    const original = 'The Band My Song';
    const track = makeTrack({ cleanArtist: 'The Band', cleanTitle: 'My Song' });
    // Artist/title plus title/artist plus title, then raw/page duplicates.
    expect(buildQueries(track, original, original)).toHaveLength(3);
    expect(buildQueries(track, 'x', 'y')).toHaveLength(5);
  });
});

describe('scoreCandidate', () => {
  it('gives the full score for an exact metadata match', () => {
    expect(
      scoreCandidate(
        {
          trackName: 'My Song',
          artistName: 'The Band',
          albumName: 'Album',
          duration: 200,
          syncedLyrics: SYNCED,
        },
        makeTrack(),
      ),
    ).toBe(110);
  });

  it('awards title points for exact, containment and token overlap matches', () => {
    const base = { artistName: 'Other' };
    expect(scoreCandidate({ ...base, trackName: 'my song' }, makeTrack())).toBe(60);
    expect(scoreCandidate({ ...base, trackName: 'My Song (Live)' }, makeTrack())).toBe(45);
    expect(scoreCandidate({ ...base, trackName: 'Song' }, makeTrack())).toBe(45);
    // "my song" vs "my song extra": artist mismatch -> 45 + 0
    expect(scoreCandidate({ ...base, trackName: 'Other Song' }, makeTrack())).toBe(12);
    expect(scoreCandidate({ ...base, trackName: '' }, makeTrack())).toBe(0);
  });

  it('awards artist points for exact, containment and token overlap matches', () => {
    expect(scoreCandidate({ trackName: 'Wrong', artistName: 'The Band' }, makeTrack())).toBe(30);
    expect(scoreCandidate({ trackName: 'Wrong', artistName: 'Band' }, makeTrack())).toBe(20);
    // A trailing feature credit is cleaned away so the artists compare equal.
    expect(scoreCandidate({ trackName: 'Wrong', artistName: 'The Band feat. Guest' }, makeTrack())).toBe(30);
    expect(scoreCandidate({ trackName: 'Wrong', artistName: 'The Other' }, makeTrack())).toBe(5);
    expect(scoreCandidate({ trackName: 'Wrong', artistName: 'Different' }, makeTrack())).toBe(0);
  });

  it('uses the first artist when scoring artist strings', () => {
    const track = makeTrack({ cleanArtist: 'The Band & Singer' });
    expect(scoreCandidate({ trackName: 'My Song', artistName: 'The Band' }, track)).toBe(90);
  });

  it('adds album points only when both sides have compatible album names', () => {
    const base = { trackName: 'Wrong', artistName: 'Different' };
    expect(scoreCandidate({ ...base, albumName: 'Album' }, makeTrack())).toBe(5);
    expect(scoreCandidate({ ...base, albumName: 'Deluxe Album Edition' }, makeTrack())).toBe(5);
    // "other album" contains "album" -> compatible; an unrelated album name earns nothing.
    expect(scoreCandidate({ ...base, albumName: 'Other Album' }, makeTrack())).toBe(5);
    expect(scoreCandidate({ ...base, albumName: 'Different Record' }, makeTrack())).toBe(0);
    expect(scoreCandidate({ ...base, albumName: 'Album' }, makeTrack({ album: '' }))).toBe(0);
    expect(scoreCandidate({ ...base, albumName: null }, makeTrack())).toBe(0);
  });

  it('scores duration proximity in three bands', () => {
    const rec = { trackName: 'My Song', artistName: 'The Band' }; // base 90
    expect(scoreCandidate({ ...rec, duration: 200 }, makeTrack())).toBe(100);
    expect(scoreCandidate({ ...rec, duration: 203 }, makeTrack())).toBe(100);
    expect(scoreCandidate({ ...rec, duration: 197 }, makeTrack())).toBe(100);
    expect(scoreCandidate({ ...rec, duration: 204 }, makeTrack())).toBe(95);
    expect(scoreCandidate({ ...rec, duration: 190 }, makeTrack())).toBe(95);
    expect(scoreCandidate({ ...rec, duration: 210 }, makeTrack())).toBe(95);
    expect(scoreCandidate({ ...rec, duration: 189 }, makeTrack())).toBe(78);
    expect(scoreCandidate({ ...rec, duration: 180 }, makeTrack())).toBe(78);
    expect(scoreCandidate({ ...rec, duration: 200 }, makeTrack({ durationMs: 0 }))).toBe(90);
    expect(scoreCandidate({ ...rec, duration: 0 }, makeTrack())).toBe(90);
    expect(scoreCandidate({ ...rec, duration: null }, makeTrack())).toBe(90);
  });

  it('penalizes instrumental and flagged fake candidates', () => {
    const rec = { trackName: 'My Song', artistName: 'The Band' };
    expect(scoreCandidate({ ...rec, instrumental: true }, makeTrack())).toBe(50);
    expect(scoreCandidate({ ...rec, isFakeLRC: true }, makeTrack())).toBe(50);
    expect(scoreCandidate({ ...rec, instrumental: true, isFakeLRC: true }, makeTrack())).toBe(10);
  });

  it('rewards real synced lyrics and penalizes fake uniformly-timed LRC', () => {
    const rec = { trackName: 'My Song', artistName: 'The Band' };
    expect(scoreCandidate({ ...rec, syncedLyrics: SYNCED }, makeTrack())).toBe(95);
    expect(scoreCandidate({ ...rec, syncedLyrics: 'not timed at all' }, makeTrack())).toBe(95);
    expect(scoreCandidate({ ...rec, plainLyrics: PLAIN }, makeTrack())).toBe(90);

    const uniform = Array.from({ length: 6 }, (_, i) => `[00:${String(i * 2).padStart(2, '0')}.00]Line ${i}`).join('\n');
    expect(scoreCandidate({ ...rec, syncedLyrics: uniform }, makeTrack())).toBe(50);
    // Short uniform text is not considered fake.
    const shortUniform = '[00:00.00]One\n[00:02.00]Two\n[00:04.00]Three';
    expect(scoreCandidate({ ...rec, syncedLyrics: shortUniform }, makeTrack())).toBe(95);
  });
});

describe('pickBestCandidate', () => {
  it('exports the match threshold used by callers', () => {
    expect(MATCH_THRESHOLD).toBe(55);
  });

  it('returns the highest scoring candidate at or above the threshold', () => {
    const candidates = [
      { id: 'wrong', trackName: 'Different', artistName: 'Nobody' },
      { id: 'title', trackName: 'My Song', artistName: 'Nobody' },
      { id: 'both', trackName: 'My Song', artistName: 'The Band' },
    ];
    const picked = pickBestCandidate(candidates, makeTrack());
    expect(picked?.candidate.id).toBe('both');
    expect(picked?.score).toBe(90);
  });

  it('returns null when every candidate is below the threshold or the list is empty', () => {
    expect(pickBestCandidate([], makeTrack())).toBeNull();
    expect(
      pickBestCandidate([{ trackName: 'Unrelated', artistName: 'Nobody' }], makeTrack()),
    ).toBeNull();
    expect(
      pickBestCandidate([{ trackName: 'My Song', artistName: 'Nobody' }], makeTrack(), 61),
    ).toBeNull();
  });

  it('keeps the first candidate on ties and accepts an exact threshold score', () => {
    const a = { id: 'a', trackName: 'My Song', artistName: 'Nobody' };
    const b = { id: 'b', trackName: 'My Song', artistName: 'Nobody' };
    expect(pickBestCandidate([a, b], makeTrack())?.candidate.id).toBe('a');
    expect(pickBestCandidate([a], makeTrack(), 60)?.candidate.id).toBe('a');
  });
});

describe('cleanOvhLyrics', () => {
  it('strips provider headers, credits, blank lines and repeated triple lines', () => {
    const repeated = 'Line one that is definitely long enough here';
    const raw = [
      'Paroles de la chanson My Song par The Band',
      'Lyrics by Someone',
      '',
      repeated,
      repeated,
      repeated,
      'Submit Corrections',
      'Final line that is definitely long enough here',
    ].join('\r\n');
    expect(cleanOvhLyrics(raw)).toBe(
      [repeated, repeated, 'Final line that is definitely long enough here'].join('\n'),
    );
  });

  it('collapses an all-duplicated block to at most two copies', () => {
    const line = 'A very long repeated line for testing purposes';
    expect(cleanOvhLyrics([line, line, line, line].join('\n'))).toBe([line, line].join('\n'));
  });

  it('returns an empty string for non-strings, short text and unusable content', () => {
    expect(cleanOvhLyrics(null)).toBe('');
    expect(cleanOvhLyrics(undefined)).toBe('');
    expect(cleanOvhLyrics(42)).toBe('');
    expect(cleanOvhLyrics({ lyrics: 'long' })).toBe('');
    expect(cleanOvhLyrics('too short')).toBe('');
    expect(cleanOvhLyrics('Paroles de la chanson X par Y\nLyrics by Z\nSubmit Corrections')).toBe('');
    expect(cleanOvhLyrics('   \n\r\n  ')).toBe('');
    expect(cleanOvhLyrics('Instrumental')).toBe('');
  });
});

describe('fetchFromLrclib', () => {
  it('fetches both exact endpoints in parallel when duration is known', async () => {
    const urls: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      urls.push(url);
      const path = new URL(url).pathname;
      if (path === '/api/get' || path === '/api/get-cached') return jsonResponse(lrclibRecord());
      return jsonResponse({}, 404);
    };
    const res = await fetchFromLrclib(
      makeTrack(),
      'My Song (Official Video)',
      'The Band',
      { signal: new AbortController().signal, fetchImpl },
    );
    expect(res).toEqual({
      ok: true,
      result: {
        provider: 'LRCLIB',
        rawSynced: SYNCED,
        rawPlain: PLAIN,
        trackName: 'My Song',
        artistName: 'The Band',
        albumName: 'Album',
        matchScore: 110,
      },
    });
    expect(urls).toHaveLength(2);
    const paths = urls.map((u) => new URL(u).pathname).sort();
    expect(paths).toEqual(['/api/get', '/api/get-cached']);
    for (const url of urls) {
      const params = new URL(url).searchParams;
      expect(params.get('track_name')).toBe('My Song');
      expect(params.get('artist_name')).toBe('The Band');
      expect(params.get('album_name')).toBe('Album');
      expect(params.get('duration')).toBe('200');
    }
  });

  it('accepts the cached endpoint alone when the live lookup returns 404', async () => {
    const fetchImpl: FetchLike = async (url) => {
      const path = new URL(url).pathname;
      if (path === '/api/get-cached') return jsonResponse(lrclibRecord());
      return jsonResponse({}, 404);
    };
    const res = await fetchFromLrclib(makeTrack(), 'My Song', 'The Band', {
      signal: new AbortController().signal,
      fetchImpl,
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.result.matchScore).toBe(110);
  });

  it('retries the exact endpoint with raw uncleaned metadata when cleaned lookup misses', async () => {
    const urls: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      urls.push(url);
      const u = new URL(url);
      if (u.pathname === '/api/get' && u.searchParams.get('track_name') === 'My Song (Official Video)') {
        return jsonResponse(lrclibRecord());
      }
      return jsonResponse({}, 404);
    };
    const res = await fetchFromLrclib(makeTrack(), 'My Song (Official Video)', 'The Band', {
      signal: new AbortController().signal,
      fetchImpl,
    });
    expect(res.ok).toBe(true);
    expect(urls).toHaveLength(4);
    expect(urls.some((u) => u.includes('track_name=My+Song+%28Official+Video%29'))).toBe(true);
  });

  it('skips the cached endpoint and duration parameter when duration is unknown', async () => {
    const urls: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      urls.push(url);
      if (new URL(url).pathname === '/api/get') return jsonResponse(lrclibRecord());
      return jsonResponse({}, 404);
    };
    const res = await fetchFromLrclib(
      makeTrack({ durationMs: 0 }),
      'My Song',
      'The Band',
      { signal: new AbortController().signal, fetchImpl },
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.result.matchScore).toBe(100);
    expect(urls).toHaveLength(1);
    expect(urls[0]).not.toContain('/get-cached');
    expect(new URL(urls[0]).searchParams.has('duration')).toBe(false);
  });

  it('searches, scores, hydrates a lyric-less candidate by id, and rejects it if hydration fails', async () => {
    const candidate = {
      id: 42,
      trackName: 'My Song',
      artistName: 'The Band',
      albumName: 'Album',
      duration: 200,
    };
    const urls: string[] = [];
    let hydrateOk = true;
    const fetchImpl: FetchLike = async (url) => {
      urls.push(url);
      const path = new URL(url).pathname;
      if (path === '/api/search') return jsonResponse([candidate]);
      if (path === '/api/get/42') {
        return hydrateOk
          ? jsonResponse(lrclibRecord({ id: 42 }))
          : jsonResponse({ error: 'not found' }, 404);
      }
      return jsonResponse({}, 404);
    };
    const ctx = { signal: new AbortController().signal, fetchImpl };
    const res = await fetchFromLrclib(makeTrack({ durationMs: 0 }), 'My Song', 'The Band', ctx);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.result.rawSynced).toBe(SYNCED);
      expect(res.result.rawPlain).toBe(PLAIN);
      expect(res.result.matchScore).toBe(100);
    }
    expect(urls.some((u) => u.includes('/api/get/42'))).toBe(true);
    const searchUrl = urls.find((u) => u.includes('/api/search'));
    expect(searchUrl).toBeDefined();
    const params = new URL(searchUrl!).searchParams;
    expect(params.get('track_name')).toBe('My Song');
    expect(params.get('artist_name')).toBe('The Band');

    // Hydration 404 leaves the candidate without lyrics -> nothing is offered.
    urls.length = 0;
    hydrateOk = false;
    const failed = await fetchFromLrclib(makeTrack({ durationMs: 0 }), 'My Song', 'The Band', {
      signal: new AbortController().signal,
      fetchImpl,
    });
    expect(failed).toEqual({ ok: false, kind: 'not-found' });
  });

  it('uses q= queries for later search attempts and accepts candidates with lyrics directly', async () => {
    const urls: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      urls.push(url);
      const u = new URL(url);
      if (u.pathname !== '/api/search') return jsonResponse({}, 404);
      if (u.searchParams.get('q') === 'My Song The Band') {
        return jsonResponse([lrclibRecord({ id: 7, duration: 205 })]);
      }
      return jsonResponse([]);
    };
    const res = await fetchFromLrclib(makeTrack({ durationMs: 0 }), 'My Song', 'The Band', {
      signal: new AbortController().signal,
      fetchImpl,
    });
    expect(res.ok).toBe(true);
    const searchUrls = urls.filter((u) => u.includes('/api/search'));
    expect(searchUrls).toHaveLength(3);
    expect(new URL(searchUrls[0]).searchParams.has('track_name')).toBe(true);
    expect(new URL(searchUrls[0]).searchParams.has('q')).toBe(false);
    expect(new URL(searchUrls[1]).searchParams.get('q')).toBe('My Song The Band');
    expect(new URL(searchUrls[2]).searchParams.get('q')).toBe('My Song');
    expect(urls.some((u) => u.includes('/api/get/7'))).toBe(false);
  });

  it.each([
    ['instrumental', { instrumental: true }],
    ['flagged fake', { isFakeLRC: true }],
  ])('rejects %s records during exact and search lookups', async (_label, flag) => {
    const fetchImpl: FetchLike = async (url) => {
      const path = new URL(url).pathname;
      if (path === '/api/get' || path === '/api/get-cached') return jsonResponse(lrclibRecord(flag));
      return jsonResponse([], 200);
    };
    const breaker = new CircuitBreaker();
    const res = await fetchFromLrclib(
      makeTrack({ durationMs: 0 }),
      'My Song',
      'The Band',
      { signal: new AbortController().signal, fetchImpl, breaker },
    );
    expect(res).toEqual({ ok: false, kind: 'not-found' });
    expect(breaker.failureScore).toBe(0);
  });

  it('drops uniformly-timed fake synced lyrics and falls back to plain lyrics', async () => {
    const uniform = Array.from({ length: 6 }, (_, i) => `[00:${String(i * 2).padStart(2, '0')}.00]Line ${i}`).join('\n');
    const fetchImpl: FetchLike = async (url) => {
      if (new URL(url).pathname === '/api/get') {
        return jsonResponse(lrclibRecord({ syncedLyrics: uniform, plainLyrics: 'Plain fallback text' }));
      }
      return jsonResponse({}, 404);
    };
    const res = await fetchFromLrclib(makeTrack(), 'My Song', 'The Band', {
      signal: new AbortController().signal,
      fetchImpl,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.result.rawSynced).toBe('');
      expect(res.result.rawPlain).toBe('Plain fallback text');
      expect(res.result.matchScore).toBe(105);
    }
  });

  it('returns not-found for 404s without informing the circuit breaker', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () => jsonResponse({}, 404));
    const breaker = new CircuitBreaker();
    const res = await fetchFromLrclib(makeTrack(), 'My Song', 'The Band', {
      signal: new AbortController().signal,
      fetchImpl,
      breaker,
    });
    expect(res).toEqual({ ok: false, kind: 'not-found' });
    expect(breaker.failureScore).toBe(0);
    expect(breaker.degraded).toBe(false);
    // Both exact endpoints plus three search queries.
    expect(fetchImpl.mock.calls.length).toBeGreaterThanOrEqual(5);
  });

  it('reports api SERVER and records weighted failures for 500 responses', async () => {
    const fetchImpl: FetchLike = async (url) => {
      if (new URL(url).pathname === '/api/search') return jsonResponse({}, 404);
      return jsonResponse({}, 500);
    };
    const breaker = new CircuitBreaker();
    const res = await fetchFromLrclib(makeTrack(), 'My Song', 'The Band', {
      signal: new AbortController().signal,
      fetchImpl,
      breaker,
    });
    expect(res).toEqual({ ok: false, kind: 'api', code: 'SERVER' });
    // /get-cached + /get failed with SERVER (1.5 each).
    expect(breaker.failureScore).toBe(3);
    expect(breaker.degraded).toBe(false);
  });

  it('returns ABORTED immediately when the context signal is already aborted', async () => {
    const ac = new AbortController();
    ac.abort();
    const fetchImpl = vi.fn<FetchLike>(async () => jsonResponse(lrclibRecord()));
    const breaker = new CircuitBreaker();
    const res = await fetchFromLrclib(makeTrack(), 'My Song', 'The Band', {
      signal: ac.signal,
      fetchImpl,
      breaker,
    });
    expect(res).toEqual({ ok: false, kind: 'api', code: 'ABORTED' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(breaker.failureScore).toBe(0);
  });
});

describe('fetchFromLyricsOvh', () => {
  const longLyrics = 'First line of the song is here\nSecond line of the song is here';

  it('tries the cleaned artist pair, then the first artist pair, and returns plain lyrics', async () => {
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      calls.push(decodeURIComponent(new URL(url).pathname));
      if (calls.length === 1) return jsonResponse({ error: 'No lyrics found' }, 404);
      return jsonResponse({
        lyrics: `Paroles de la chanson My Song par Artist A\n\n${longLyrics}\nSubmit Corrections`,
      });
    };
    const breaker = new CircuitBreaker();
    const track = makeTrack({
      title: 'Raw Title',
      artist: 'Raw Artist',
      cleanTitle: 'My Song',
      cleanArtist: 'Artist A & Artist B',
    });
    const res = await fetchFromLyricsOvh(track, 'Raw Title', 'Raw Artist', {
      signal: new AbortController().signal,
      fetchImpl,
      breaker,
    });
    expect(calls).toEqual(['/v1/Artist A & Artist B/My Song', '/v1/Artist A/My Song']);
    expect(res).toEqual({
      ok: true,
      result: {
        provider: 'lyrics.ovh',
        rawSynced: '',
        rawPlain: longLyrics,
        trackName: 'Raw Title',
        artistName: 'Raw Artist',
        albumName: 'Album',
        matchScore: 0,
      },
    });
    expect(breaker.failureScore).toBe(0);
  });

  it('falls back to the raw metadata pair after cleaned pairs miss', async () => {
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      const path = decodeURIComponent(new URL(url).pathname);
      calls.push(path);
      if (path === '/v1/Raw Artist/Raw Title') return jsonResponse({ lyrics: longLyrics });
      return jsonResponse({}, 404);
    };
    const track = makeTrack({
      title: 'Raw Title',
      artist: 'Raw Artist',
      cleanTitle: 'My Song',
      cleanArtist: 'Artist A & Artist B',
    });
    const res = await fetchFromLyricsOvh(track, 'Raw Title', 'Raw Artist', {
      signal: new AbortController().signal,
      fetchImpl,
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.result.rawPlain).toBe(longLyrics);
    expect(calls).toEqual([
      '/v1/Artist A & Artist B/My Song',
      '/v1/Artist A/My Song',
      '/v1/Raw Artist/Raw Title',
    ]);
  });

  it('deduplicates identical candidate pairs', async () => {
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      calls.push(decodeURIComponent(new URL(url).pathname));
      return jsonResponse({ lyrics: longLyrics });
    };
    const track = makeTrack({
      title: 'My Song',
      artist: 'The Band',
      cleanTitle: 'My Song',
      cleanArtist: 'The Band',
    });
    const res = await fetchFromLyricsOvh(track, 'My Song', 'The Band', {
      signal: new AbortController().signal,
      fetchImpl,
    });
    expect(res.ok).toBe(true);
    expect(calls).toEqual(['/v1/The Band/My Song']);
  });

  it('returns not-found when every pair is 404 or returns unusable text', async () => {
    const fetchImpl: FetchLike = async (url) => {
      if (decodeURIComponent(new URL(url).pathname) === '/v1/The Band/My Song') {
        return jsonResponse({ lyrics: 'too short' });
      }
      return jsonResponse({}, 404);
    };
    const track = makeTrack({
      title: 'Raw Title',
      artist: 'Raw Artist',
      cleanTitle: 'My Song',
      cleanArtist: 'Artist A',
    });
    const breaker = new CircuitBreaker();
    const res = await fetchFromLyricsOvh(track, 'Raw Title', 'Raw Artist', {
      signal: new AbortController().signal,
      fetchImpl,
      breaker,
    });
    expect(res).toEqual({ ok: false, kind: 'not-found' });
    expect(breaker.failureScore).toBe(0);
  });

  it('continues after an API failure and can still succeed on a later pair', async () => {
    let n = 0;
    const fetchImpl: FetchLike = async () => {
      n++;
      if (n === 1) return jsonResponse({}, 500);
      return jsonResponse({ lyrics: longLyrics });
    };
    // Raw metadata is distinct from the cleaned pair, so the second attempt is reached.
    const res = await fetchFromLyricsOvh(makeTrack(), 'My Song (Official Video)', 'The Band', {
      signal: new AbortController().signal,
      fetchImpl,
    });
    expect(res.ok).toBe(true);
  });

  it('reports the last non-404 API error and informs the breaker', async () => {
    const fetchImpl: FetchLike = async (url) => {
      if (decodeURIComponent(new URL(url).pathname) === '/v1/The Band/My Song') {
        return jsonResponse({}, 500);
      }
      return jsonResponse({}, 404);
    };
    const breaker = new CircuitBreaker();
    const track = makeTrack({
      title: 'Raw Title',
      artist: 'Raw Artist',
      cleanTitle: 'My Song',
      cleanArtist: 'The Band',
    });
    const res = await fetchFromLyricsOvh(track, 'Raw Title', 'Raw Artist', {
      signal: new AbortController().signal,
      fetchImpl,
      breaker,
    });
    expect(res).toEqual({ ok: false, kind: 'api', code: 'SERVER' });
    expect(breaker.failureScore).toBe(1.5);
  });

  it('returns ABORTED without fetching when the context signal is already aborted', async () => {
    const ac = new AbortController();
    ac.abort();
    const fetchImpl = vi.fn<FetchLike>(async () => jsonResponse({ lyrics: longLyrics }));
    const breaker = new CircuitBreaker();
    const res = await fetchFromLyricsOvh(makeTrack(), 'My Song', 'The Band', {
      signal: ac.signal,
      fetchImpl,
      breaker,
    });
    expect(res).toEqual({ ok: false, kind: 'api', code: 'ABORTED' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(breaker.failureScore).toBe(0);
  });
});

describe('NetEase helpers', () => {
  it('parses valid cloudsearch results (ar/al/dt) and legacy get results, ignoring malformed entries', () => {
    const out = parseNeteaseSearch({
      code: 200,
      result: {
        songs: [
          null,
          { id: 0, name: 'No id' },
          { id: 1, name: '' },
          {
            id: 2,
            name: 'Song A',
            ar: [{ name: 'Artist A' }, null, { name: 'Artist B' }],
            al: { name: 'Album' },
            dt: 200_000,
          },
          { id: 3, name: 'Song B', ar: 'nope', dt: -1 },
          {
            id: 4,
            name: 'Song C',
            artists: [{ name: 'Artist C' }],
            album: { name: 'Old Album' },
            duration: 123_000,
          },
        ],
      },
    });
    expect(out).toEqual({
      ok: true,
      songs: [
        { id: 2, name: 'Song A', artist: 'Artist A, Artist B', album: 'Album', durationMs: 200_000 },
        { id: 3, name: 'Song B', artist: '', album: '', durationMs: 0 },
        { id: 4, name: 'Song C', artist: 'Artist C', album: 'Old Album', durationMs: 123_000 },
      ],
    });
    expect(parseNeteaseSearch({ code: 406, result: {} })).toEqual({ ok: false, songs: [], code: 406 });
    expect(parseNeteaseSearch(null)).toEqual({ ok: false, songs: [] });
  });

  it('strips credit lines and keeps real synced LRC', () => {
    const raw = [
      '[00:00.000] 作词 : The Band',
      '[00:00.500] Composer: Someone',
      '[00:01.00]Hello world',
      '[00:04.50]Second line',
    ].join('\r\n');
    expect(cleanNeteaseLyrics(raw)).toEqual({
      synced: '[00:01.00]Hello world\n[00:04.50]Second line',
      plain: '',
    });
  });

  it('rejects instrumental placeholders, empty input and synthetic timing', () => {
    expect(cleanNeteaseLyrics('')).toEqual({ synced: '', plain: '' });
    expect(cleanNeteaseLyrics(null)).toEqual({ synced: '', plain: '' });
    expect(cleanNeteaseLyrics('[00:00.00]纯音乐，请欣赏')).toEqual({ synced: '', plain: '' });
    const uniform = Array.from({ length: 8 }, (_, i) => `[00:${String(i * 2).padStart(2, '0')}.00]Line ${i}`).join('\n');
    const out = cleanNeteaseLyrics(uniform);
    expect(out.synced).toBe('');
    expect(out.plain).toBe(Array.from({ length: 8 }, (_, i) => `Line ${i}`).join('\n'));
  });
});

describe('fetchFromNetease', () => {
  function searchBody(ids: number[], name = 'My Song', artist = 'The Band'): Record<string, unknown> {
    return {
      code: 200,
      result: {
        songs: ids.map((id) => ({
          id,
          name,
          ar: [{ name: artist }],
          al: { name: 'Album' },
          dt: 200_000,
        })),
      },
    };
  }

  it('searches, fetches the top candidate lyric and returns cleaned synced NetEase lyrics', async () => {
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      calls.push(url);
      if (url.includes('/api/cloudsearch/pc')) return jsonResponse(searchBody([1874585362]));
      if (url.includes('/api/song/lyric')) {
        return jsonResponse({
          code: 200,
          lrc: {
            lyric: '[00:00.000] 作词 : The Band\n[00:01.00]Hello world\n[00:04.50]Second line',
          },
        });
      }
      return jsonResponse({}, 404);
    };
    const breaker = new CircuitBreaker();
    const res = await fetchFromNetease(makeTrack(), 'My Song (Official Video)', 'The Band', {
      signal: new AbortController().signal,
      fetchImpl,
      breaker,
    });
    expect(res).toEqual({
      ok: true,
      result: {
        provider: 'NetEase',
        rawSynced: '[00:01.00]Hello world\n[00:04.50]Second line',
        rawPlain: '',
        trackName: 'My Song',
        artistName: 'The Band',
        albumName: 'Album',
        matchScore: 110,
      },
    });
    expect(calls.some((u) => u.includes('/api/cloudsearch/pc') && u.includes('type=1'))).toBe(true);
    expect(calls.some((u) => u.includes('/api/song/lyric?id=1874585362'))).toBe(true);
    expect(breaker.failureScore).toBe(0);
  });

  it('skips candidates with empty lyrics and tries the next ranked result', async () => {
    const lyricIds: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      if (url.includes('/api/cloudsearch/pc')) return jsonResponse(searchBody([111, 222]));
      if (url.includes('/api/song/lyric')) {
        const id = new URL(url).searchParams.get('id') ?? '';
        lyricIds.push(id);
        if (id === '111') return jsonResponse({ code: 200, lrc: { lyric: '' } });
        return jsonResponse({
          code: 200,
          lrc: { lyric: '[00:01.00]Hello world\n[00:04.50]Second line' },
        });
      }
      return jsonResponse({}, 404);
    };
    const res = await fetchFromNetease(makeTrack(), 'My Song (Official Video)', 'The Band', {
      signal: new AbortController().signal,
      fetchImpl,
    });
    expect(res.ok).toBe(true);
    expect(lyricIds[0]).toBe('111');
    expect(lyricIds.includes('222')).toBe(true);
  });

  it('returns not-found when search yields nothing or no lyric is usable', async () => {
    const emptySearch: FetchLike = async (url) =>
      url.includes('/api/cloudsearch/pc') ? jsonResponse({ code: 200, result: { songs: [] } }) : jsonResponse({}, 404);
    const breaker = new CircuitBreaker();
    expect(
      await fetchFromNetease(makeTrack(), 'My Song', 'The Band', {
        signal: new AbortController().signal,
        fetchImpl: emptySearch,
        breaker,
      }),
    ).toEqual({ ok: false, kind: 'not-found' });
    expect(breaker.failureScore).toBe(0);

    const noLyric: FetchLike = async (url) => {
      if (url.includes('/api/cloudsearch/pc')) return jsonResponse(searchBody([111]));
      if (url.includes('/api/song/lyric')) return jsonResponse({ code: 200, lrc: { lyric: '' } });
      return jsonResponse({}, 404);
    };
    expect(
      await fetchFromNetease(makeTrack(), 'My Song', 'The Band', {
        signal: new AbortController().signal,
        fetchImpl: noLyric,
      }),
    ).toEqual({ ok: false, kind: 'not-found' });
  });

  it('reports API errors and records them on the circuit breaker', async () => {
    const breaker = new CircuitBreaker();
    const failingSearch: FetchLike = async () => jsonResponse({}, 503);
    const res = await fetchFromNetease(makeTrack(), 'My Song', 'The Band', {
      signal: new AbortController().signal,
      fetchImpl: failingSearch,
      breaker,
    });
    expect(res).toEqual({ ok: false, kind: 'api', code: 'SERVER' });
    expect(breaker.failureScore).toBeGreaterThan(0);

    const badCode: FetchLike = async (url) =>
      url.includes('/api/cloudsearch/pc')
        ? jsonResponse({ code: 406, result: {} })
        : jsonResponse({}, 404);
    const breaker2 = new CircuitBreaker();
    const res2 = await fetchFromNetease(makeTrack(), 'My Song', 'The Band', {
      signal: new AbortController().signal,
      fetchImpl: badCode,
      breaker: breaker2,
    });
    expect(res2).toEqual({ ok: false, kind: 'api', code: 'SERVER' });
    expect(breaker2.failureScore).toBeGreaterThan(0);
  });

  it('returns ABORTED without fetching when the signal is already aborted', async () => {
    const ac = new AbortController();
    ac.abort();
    const fetchImpl = vi.fn<FetchLike>(async () => jsonResponse({}));
    const res = await fetchFromNetease(makeTrack(), 'My Song', 'The Band', {
      signal: ac.signal,
      fetchImpl,
    });
    expect(res).toEqual({ ok: false, kind: 'api', code: 'ABORTED' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
