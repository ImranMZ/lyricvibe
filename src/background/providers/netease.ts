import type { TrackInfo } from '../../core/lyrics/model';
import { parseLrc } from '../../core/lyrics/lrc';
import { isFakeLrc } from '../../core/lyrics/fakeLrc';
import type { ApiErrorCode } from './apiFetch';
import { fetchJson } from './apiFetch';
import { buildQueries } from './queries';
import { MATCH_THRESHOLD, scoreCandidate, type ScoreCandidate } from './scoring';
import type { ProviderContext, ProviderOutcome } from './types';

const BASE = 'https://music.163.com';

export const NETEASE_TIMEOUTS = {
  search: 8000,
  lyric: 8000,
} as const;

const MAX_QUERIES = 3;
const MAX_LYRIC_LOOKUPS = 3;
const MAX_RESULTS = 10;

/**
 * Credit lines NetEase prepends to synced lyrics ("作词 : …", "Composer: …"). They are not lyrics
 * and would otherwise be rendered as timed lines at the start of the song.
 */
const CREDIT_LINE =
  /^(?:作词|作曲|编曲|制作人?|监制|出品人?|词|曲|原唱|演唱|和声|混音|母带|录音|吉他|贝斯|鼓|键盘|弦乐|配唱制作人?|人声编辑|统筹|企划|营销|发行|版权|出品方?|OP|SP|Lyricist|Composer|Arranger|Producer|Co-?Producer|Executive Producer|Written by|Words by|Music by|Lyrics by|Mixed by|Mix(?:ing)? Engineer|Mastered by|Mastering Engineer|Recorded by|Recording Engineer|Vocals?|Background Vocals?|Guitars?|Bass|Drums?|Keyboards?|Piano|Strings?|Synthesizers?|Programming)\s*[:：]\s*/i;

const INSTRUMENTAL_LINE = /^(?:纯音乐[，,、\s]*请欣赏|此歌曲为没有填词的纯音乐.*)$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

export interface NeteaseSong {
  id: number;
  name: string;
  artist: string;
  album: string;
  durationMs: number;
}

/** Validate and normalize a NetEase search response. `ok: false` with a code means an API-level error. */
export function parseNeteaseSearch(data: unknown): { ok: boolean; songs: NeteaseSong[]; code?: number } {
  if (!isRecord(data)) return { ok: false, songs: [] };
  const code = typeof data.code === 'number' ? data.code : 200;
  if (code !== 200) return { ok: false, songs: [], code };
  const result = isRecord(data.result) ? data.result : null;
  const rawSongs = result && Array.isArray(result.songs) ? result.songs : [];
  const songs: NeteaseSong[] = [];
  for (const raw of rawSongs) {
    if (!isRecord(raw)) continue;
    const id = typeof raw.id === 'number' && Number.isFinite(raw.id) ? raw.id : 0;
    const name = text(raw.name);
    if (id <= 0 || !name) continue;
    const artists = Array.isArray(raw.ar)
      ? raw.ar.map((a) => (isRecord(a) ? text(a.name) : '')).filter(Boolean)
      : Array.isArray(raw.artists)
        ? raw.artists.map((a) => (isRecord(a) ? text(a.name) : '')).filter(Boolean)
        : [];
    const album = isRecord(raw.al)
      ? text(raw.al.name)
      : isRecord(raw.album)
        ? text(raw.album.name)
        : '';
    const rawDuration = typeof raw.dt === 'number' ? raw.dt : raw.duration;
    const durationMs =
      typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0;
    songs.push({ id, name, artist: artists.join(', '), album, durationMs });
    if (songs.length >= MAX_RESULTS) break;
  }
  return { ok: true, songs };
}

function splitTimestamps(line: string): { tags: string; body: string } {
  const m = /^((?:\s*\[[^\]]+\])+)(.*)$/.exec(line);
  if (!m) return { tags: '', body: line };
  return { tags: m[1], body: m[2] };
}

/**
 * Clean a NetEase LRC payload: drop credit lines and instrumental placeholders, reject synthetic
 * (uniformly spaced) timestamps, and fall back to plain text when no usable timestamps remain.
 */
export function cleanNeteaseLyrics(raw: unknown): { synced: string; plain: string } {
  const src = typeof raw === 'string' ? raw.replace(/\r/g, '') : '';
  if (!src.trim()) return { synced: '', plain: '' };
  const kept: string[] = [];
  for (const line of src.split('\n')) {
    const { tags, body } = splitTimestamps(line);
    const trimmed = body.trim();
    if (!trimmed) {
      if (tags) kept.push(line.trimEnd());
      continue;
    }
    if (CREDIT_LINE.test(trimmed)) continue;
    if (INSTRUMENTAL_LINE.test(trimmed)) return { synced: '', plain: '' };
    kept.push(line.trimEnd());
  }
  const cleaned = kept.join('\n').trim();
  if (!cleaned) return { synced: '', plain: '' };

  const parsed = parseLrc(cleaned);
  if (parsed.synced && parsed.lines.length > 0 && !isFakeLrc(parsed)) {
    return { synced: cleaned, plain: '' };
  }

  const plain = kept
    .map((l) => splitTimestamps(l).body.trim())
    .filter(Boolean)
    .join('\n')
    .trim();
  if (plain.length < 10) return { synced: '', plain: '' };
  const words = plain.toLowerCase().replace(/[^a-z\s]/g, '').trim();
  if (words === 'instrumental') return { synced: '', plain: '' };
  return { synced: '', plain };
}

function toCandidate(song: NeteaseSong, lyrics?: { synced: string; plain: string }): ScoreCandidate {
  return {
    trackName: song.name,
    artistName: song.artist,
    albumName: song.album,
    duration: song.durationMs > 0 ? song.durationMs / 1000 : null,
    instrumental: false,
    syncedLyrics: lyrics?.synced || null,
    plainLyrics: lyrics?.plain || null,
  };
}

/**
 * NetEase Cloud Music lookup (third provider, unofficial public endpoints):
 *  1. `/api/cloudsearch/pc` over up to three cleaned queries (songs only, limit 10)
 *  2. rank candidates by the shared scorer, then fetch `/api/song/lyric` for the best few until
 *     one returns usable lyrics (several NetEase entries for a song carry no lyric at all)
 * Same contracts as the other providers: per-request API errors are reported as an outcome and
 * only transport/API failures are recorded on the circuit breaker.
 */
export async function fetchFromNetease(
  track: TrackInfo,
  rawTitle: string,
  rawArtist: string,
  ctx: ProviderContext,
): Promise<ProviderOutcome> {
  let lastError: ApiErrorCode | null = null;

  const request = async (
    url: string,
    timeoutMs: number,
  ): Promise<{ ok: boolean; data?: unknown; error?: ApiErrorCode }> => {
    if (ctx.signal.aborted) return { ok: false, error: 'ABORTED' };
    const res = await fetchJson<unknown>(url, { timeoutMs, signal: ctx.signal, fetchImpl: ctx.fetchImpl });
    if (res.ok) {
      ctx.breaker?.recordSuccess();
      return { ok: true, data: res.data };
    }
    if (res.error === 'ABORTED') return { ok: false, error: 'ABORTED' };
    if (res.error !== 'NOT_FOUND') {
      lastError = res.error;
      ctx.breaker?.recordFailure(res.error);
    }
    return { ok: false, error: res.error };
  };

  const songs: NeteaseSong[] = [];
  const seen = new Set<number>();
  const queries = buildQueries(track, `${rawArtist} ${rawTitle}`.trim());
  for (let i = 0; i < queries.length && i < MAX_QUERIES; i++) {
    if (ctx.signal.aborted) break;
    const params = new URLSearchParams({ s: queries[i], type: '1', offset: '0', limit: String(MAX_RESULTS) });
    // `/api/cloudsearch/pc` is the stable web search endpoint; `/api/search/get` intermittently
    // returned unrelated popular songs for valid queries when called from the extension worker.
    const res = await request(`${BASE}/api/cloudsearch/pc?${params.toString()}`, NETEASE_TIMEOUTS.search);
    if (!res.ok) {
      if (res.error === 'NOT_FOUND') continue;
      break;
    }
    const parsed = parseNeteaseSearch(res.data);
    if (!parsed.ok) {
      lastError = 'SERVER';
      ctx.breaker?.recordFailure('SERVER');
      continue;
    }
    for (const song of parsed.songs) {
      if (seen.has(song.id)) continue;
      seen.add(song.id);
      songs.push(song);
    }
    if (songs.length >= 6) break;
  }

  if (songs.length > 0) {
    // A synced match earns +5 in the shared scorer, so pre-rank one notch below the threshold.
    const ranked = songs
      .map((song) => ({ song, score: scoreCandidate(toCandidate(song), track) }))
      .filter((r) => r.score >= MATCH_THRESHOLD - 5)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_LYRIC_LOOKUPS);

    for (const { song } of ranked) {
      if (ctx.signal.aborted) break;
      const params = new URLSearchParams({ id: String(song.id), lv: '1', kv: '1', tv: '-1' });
      const res = await request(`${BASE}/api/song/lyric?${params.toString()}`, NETEASE_TIMEOUTS.lyric);
      if (!res.ok) continue;
      const body = isRecord(res.data) ? res.data : null;
      if (body && typeof body.code === 'number' && body.code !== 200) {
        lastError = 'SERVER';
        continue;
      }
      const lyrics = cleanNeteaseLyrics(body && isRecord(body.lrc) ? body.lrc.lyric : '');
      if (!lyrics.synced && !lyrics.plain) continue;
      const finalScore = scoreCandidate(toCandidate(song, lyrics), track);
      if (finalScore < MATCH_THRESHOLD) continue;
      // Candidates are ranked best-first: the first that yields usable lyrics is the answer.
      return {
        ok: true,
        result: {
          provider: 'NetEase',
          rawSynced: lyrics.synced,
          rawPlain: lyrics.plain,
          trackName: song.name,
          artistName: song.artist,
          albumName: song.album,
          matchScore: finalScore,
        },
      };
    }
  }

  if (lastError) return { ok: false, kind: 'api', code: lastError };
  if (ctx.signal.aborted) return { ok: false, kind: 'api', code: 'ABORTED' };
  return { ok: false, kind: 'not-found' };
}
