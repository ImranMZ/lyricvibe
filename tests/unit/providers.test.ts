import { describe, expect, it, vi } from 'vitest';
import type { TrackInfo } from '../../src/core/lyrics/model';
import { CircuitBreaker } from '../../src/background/health';
import { buildQueries } from '../../src/background/providers/queries';
import {
  MATCH_THRESHOLD,
  pickBestCandidate,
  scoreCandidate,
} from '../../src/background/providers/scoring';
import {
  chooseNeteaseLyrics,
  cleanNeteaseLyrics,
  fetchFromNetease,
  parseNeteaseSearch,
  splitTimestamps,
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
const YRC =
  '[1000,2000](1000,400,0)Hello (1500,500,0)world\n[4500,1500](4500,600,0)Second (5200,700,0)line';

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
    expect(scoreCandidate({ ...base, trackName: 'My Song Extra' }, makeTrack())).toBe(45);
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

  it('splits leading timestamp tags from the line body', () => {
    expect(splitTimestamps('[00:01.00][00:05.00]Hello')).toEqual({
      tags: '[00:01.00][00:05.00]',
      body: 'Hello',
    });
    expect(splitTimestamps('[1000,2000](1000,400,0)Hello')).toEqual({
      tags: '[1000,2000]',
      body: '(1000,400,0)Hello',
    });
    expect(splitTimestamps('plain line')).toEqual({ tags: '', body: 'plain line' });
  });

  it('strips text credit lines and keeps real synced LRC', () => {
    const raw = [
      '[00:00.000] \u4f5c\u8bcd : The Band',
      '[00:00.200] Composer: Someone',
      'Lyrics by: Another Person',
      '[00:00.500] Arranger: Someone Else',
      '[00:01.00]Hello world',
      '[00:04.50]Second line',
    ].join('\r\n');
    expect(cleanNeteaseLyrics(raw)).toEqual({
      synced: '[00:01.00]Hello world\n[00:04.50]Second line',
      plain: '',
    });
  });

  it('strips NetEase JSON credit metadata lines', () => {
    const raw = [
      '[00:00.000]{"t":0,"c":[{"tx":"\u4f5c\u8bcd: "},{"tx":"Someone"}]}',
      '{"t":0,"c":[{"tx":"Composer: "}]}',
      '[00:01.00]Hello world',
      '[00:04.50]Second line',
    ].join('\n');
    const out = cleanNeteaseLyrics(raw);
    expect(out).toEqual({ synced: '[00:01.00]Hello world\n[00:04.50]Second line', plain: '' });
    expect(out.synced).not.toContain('"t"');
  });

  it('keeps a lyric line that merely starts with a brace but is not JSON metadata', () => {
    const raw = '[00:01.00]{Hello} world\n[00:04.50]{Second} line';
    expect(cleanNeteaseLyrics(raw)).toEqual({ synced: raw, plain: '' });
  });

  it('strips credits from plain-only lyrics too', () => {
    const raw = [
      'Lyrics by: Someone',
      '[00:00.00]{"t":0,"c":[{"tx":"Composer: "}]}',
      'First line of the song is here',
      'Second line of the song is here',
    ].join('\n');
    expect(cleanNeteaseLyrics(raw)).toEqual({
      synced: '',
      plain: 'First line of the song is here\nSecond line of the song is here',
    });
  });

  it('rejects instrumental placeholders, empty input and synthetic timing', () => {
    expect(cleanNeteaseLyrics('')).toEqual({ synced: '', plain: '' });
    expect(cleanNeteaseLyrics(null)).toEqual({ synced: '', plain: '' });
    expect(cleanNeteaseLyrics('[00:00.00]\u7eaf\u97f3\u4e50\uff0c\u8bf7\u6b23\u8d4f')).toEqual({
      synced: '',
      plain: '',
    });
    const uniform = Array.from({ length: 8 }, (_, i) => `[00:${String(i * 2).padStart(2, '0')}.00]Line ${i}`).join('\n');
    const out = cleanNeteaseLyrics(uniform);
    expect(out.synced).toBe('');
    expect(out.plain).toBe(Array.from({ length: 8 }, (_, i) => `Line ${i}`).join('\n'));
  });

  it('keeps YRC word-timed text as synced output', () => {
    expect(cleanNeteaseLyrics(YRC)).toEqual({ synced: YRC, plain: '' });
  });

  it('chooses YRC over LRC when it has word timing and covers most lines', () => {
    const lrc = '[00:01.00]Hello world\n[00:04.50]Second line';
    expect(chooseNeteaseLyrics(lrc, YRC)).toEqual({ synced: YRC, plain: '' });
  });

  it('falls back to LRC when YRC is missing, malformed, lacks word timing or is incomplete', () => {
    const lrc = '[00:01.00]Hello world\n[00:04.50]Second line\n[00:08.00]Third line';
    // Missing or empty YRC.
    expect(chooseNeteaseLyrics(lrc, '')).toEqual({ synced: lrc, plain: '' });
    expect(chooseNeteaseLyrics(lrc, null)).toEqual({ synced: lrc, plain: '' });
    // YRC-shaped lines without any word tags do not count as word timing.
    const noWords = '[1000,2000]Hello world\n[4500,1500]Second line';
    expect(chooseNeteaseLyrics(lrc, noWords)).toEqual({ synced: lrc, plain: '' });
    // Only 1 of 3 lines covered (< 50%).
    const partial = '[1000,2000](1000,400,0)Hello (1500,500,0)world';
    expect(chooseNeteaseLyrics(lrc, partial)).toEqual({ synced: lrc, plain: '' });
    // Two of three lines is >= 50%, so YRC wins.
    const enough = `${YRC}\n[8000,1200](8000,400,0)Third (8400,500,0)line`;
    expect(chooseNeteaseLyrics(lrc, enough)).toEqual({ synced: enough, plain: '' });
  });

  it('uses YRC even when there is no LRC at all', () => {
    expect(chooseNeteaseLyrics('', YRC)).toEqual({ synced: YRC, plain: '' });
    // With neither payload usable, the LRC result (empty) is returned.
    expect(chooseNeteaseLyrics('', '')).toEqual({ synced: '', plain: '' });
  });

  it('keeps plain LRC output when the LRC only has plain text', () => {
    const plain = 'First line of the song is here\nSecond line of the song is here';
    const lrcOut = cleanNeteaseLyrics(plain);
    expect(lrcOut).toEqual({ synced: '', plain });
    // YRC still wins over plain LRC because it is synced with word timing.
    expect(chooseNeteaseLyrics(plain, YRC)).toEqual({ synced: YRC, plain: '' });
    // Empty YRC returns the plain LRC result untouched.
    expect(chooseNeteaseLyrics(plain, '')).toEqual(lrcOut);
  });
});

describe('fetchFromNetease', () => {
  function searchBody(ids: number[], name = 'My Song', artist = 'The Band', dt = 200_000): Record<string, unknown> {
    return {
      code: 200,
      result: {
        songs: ids.map((id) => ({
          id,
          name,
          ar: [{ name: artist }],
          al: { name: 'Album' },
          dt,
        })),
      },
    };
  }

  function lyricResponse(lrc: string, yrc = ''): Record<string, unknown> {
    return { code: 200, lrc: { lyric: lrc }, ...(yrc ? { yrc: { lyric: yrc } } : {}) };
  }

  it('searches, fetches the top candidate lyric via lyric/v1 and returns cleaned synced NetEase lyrics', async () => {
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      calls.push(url);
      if (url.includes('/api/cloudsearch/pc')) return jsonResponse(searchBody([1874585362]));
      if (url.includes('/api/song/lyric/v1')) {
        return jsonResponse(
          lyricResponse('[00:00.000] \u4f5c\u8bcd : The Band\n[00:01.00]Hello world\n[00:04.50]Second line'),
        );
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
    expect(calls.some((u) => u.includes('/api/song/lyric/v1?id=1874585362'))).toBe(true);
    const lyricUrl = calls.find((u) => u.includes('/api/song/lyric/v1'))!;
    const params = new URL(lyricUrl).searchParams;
    expect(params.get('cp')).toBe('false');
    expect(params.get('lv')).toBe('1');
    expect(params.get('yv')).toBe('1');
    expect(params.get('tv')).toBe('0');
    expect(breaker.failureScore).toBe(0);
  });

  it('prefers word-level YRC timing returned alongside the LRC', async () => {
    const fetchImpl: FetchLike = async (url) => {
      if (url.includes('/api/cloudsearch/pc')) return jsonResponse(searchBody([42]));
      if (url.includes('/api/song/lyric/v1')) return jsonResponse(lyricResponse(SYNCED, YRC));
      return jsonResponse({}, 404);
    };
    const res = await fetchFromNetease(makeTrack(), 'My Song', 'The Band', {
      signal: new AbortController().signal,
      fetchImpl,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.result.rawSynced).toBe(YRC);
      expect(res.result.rawPlain).toBe('');
      expect(res.result.matchScore).toBe(110);
    }
  });

  it('returns plain lyrics when NetEase has no synced lyrics', async () => {
    const plain = 'First line of the song is here\nSecond line of the song is here';
    const fetchImpl: FetchLike = async (url) => {
      if (url.includes('/api/cloudsearch/pc')) return jsonResponse(searchBody([42]));
      if (url.includes('/api/song/lyric/v1')) return jsonResponse(lyricResponse(plain));
      return jsonResponse({}, 404);
    };
    const res = await fetchFromNetease(makeTrack(), 'My Song', 'The Band', {
      signal: new AbortController().signal,
      fetchImpl,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.result.rawSynced).toBe('');
      expect(res.result.rawPlain).toBe(plain);
    }
  });

  it('prefers a candidate whose duration matches the detected track', async () => {
    const fetchImpl: FetchLike = async (url) => {
      if (url.includes('/api/cloudsearch/pc')) {
        return jsonResponse({
          code: 200,
          result: {
            songs: [
              { id: 1, name: 'My Song', ar: [{ name: 'The Band' }], al: { name: 'Album' }, dt: 260_000 },
              { id: 2, name: 'My Song', ar: [{ name: 'The Band' }], al: { name: 'Album' }, dt: 201_000 },
            ],
          },
        });
      }
      if (url.includes('/api/song/lyric/v1')) {
        const id = new URL(url).searchParams.get('id');
        return jsonResponse(lyricResponse(id === '2' ? YRC : SYNCED));
      }
      return jsonResponse({}, 404);
    };
    const res = await fetchFromNetease(makeTrack({ durationMs: 200_000 }), 'My Song', 'The Band', {
      signal: new AbortController().signal,
      fetchImpl,
    });
    expect(res.ok).toBe(true);
    // The well-matched duration (id 2) is tried first and its YRC lyrics win.
    if (res.ok) expect(res.result.rawSynced).toBe(YRC);
  });

  it('tries later search queries when the first query returns nothing', async () => {
    let searches = 0;
    const fetchImpl: FetchLike = async (url) => {
      if (url.includes('/api/cloudsearch/pc')) {
        searches++;
        return jsonResponse(searches === 1 ? { code: 200, result: { songs: [] } } : searchBody([42]));
      }
      if (url.includes('/api/song/lyric/v1')) return jsonResponse(lyricResponse(SYNCED));
      return jsonResponse({}, 404);
    };
    const res = await fetchFromNetease(makeTrack(), 'My Song', 'The Band', {
      signal: new AbortController().signal,
      fetchImpl,
    });
    expect(res.ok).toBe(true);
    expect(searches).toBeGreaterThanOrEqual(2);
  });

  it('skips candidates with empty lyrics and tries the next ranked result', async () => {
    const lyricIds: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      if (url.includes('/api/cloudsearch/pc')) return jsonResponse(searchBody([111, 222]));
      if (url.includes('/api/song/lyric/v1')) {
        const id = new URL(url).searchParams.get('id') ?? '';
        lyricIds.push(id);
        if (id === '111') return jsonResponse(lyricResponse(''));
        return jsonResponse(lyricResponse('[00:01.00]Hello world\n[00:04.50]Second line'));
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
      if (url.includes('/api/song/lyric/v1')) return jsonResponse(lyricResponse(''));
      return jsonResponse({}, 404);
    };
    expect(
      await fetchFromNetease(makeTrack(), 'My Song', 'The Band', {
        signal: new AbortController().signal,
        fetchImpl: noLyric,
      }),
    ).toEqual({ ok: false, kind: 'not-found' });
  });

  it('does not match candidates far below the score threshold', async () => {
    const fetchImpl = vi.fn<FetchLike>(async (url) => {
      if (url.includes('/api/cloudsearch/pc')) return jsonResponse(searchBody([111], 'Unrelated Song', 'Nobody', 30_000));
      return jsonResponse(lyricResponse(SYNCED));
    });
    const res = await fetchFromNetease(makeTrack(), 'My Song', 'The Band', {
      signal: new AbortController().signal,
      fetchImpl,
    });
    expect(res).toEqual({ ok: false, kind: 'not-found' });
    expect(fetchImpl.mock.calls.some(([u]) => u.includes('/api/song/lyric'))).toBe(false);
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

  it('reports an API error when the lyric endpoint returns a non-200 code for every candidate', async () => {
    const fetchImpl: FetchLike = async (url) => {
      if (url.includes('/api/cloudsearch/pc')) return jsonResponse(searchBody([42]));
      if (url.includes('/api/song/lyric/v1')) return jsonResponse({ code: 500 });
      return jsonResponse({}, 404);
    };
    const res = await fetchFromNetease(makeTrack(), 'My Song', 'The Band', {
      signal: new AbortController().signal,
      fetchImpl,
    });
    expect(res).toEqual({ ok: false, kind: 'api', code: 'SERVER' });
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
