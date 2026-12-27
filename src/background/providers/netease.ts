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

const MAX_QUERIES = 4;
const MAX_RESULTS = 12;
const MAX_SONGS = 12;
const MAX_LYRIC_LOOKUPS = 5;
/** YRC word timing is preferred only when it covers at least this share of the plain LRC lines. */
const YRC_MIN_COVERAGE = 0.5;

/**
 * Credit lines NetEase prepends to synced lyrics ("作词 : …", "Composer: …"). They are not lyrics
 * and would otherwise be rendered as timed lines at the start of the song.
 */
const CREDIT_LINE =
  /^(?:作词|作曲|编曲|制作人?|监制|出品人?|词|曲|原唱|演唱|和声|混音|母带|录音|吉他|贝斯|鼓|键盘|弦乐|配唱制作人?|人声编辑|统筹|企划|营销|发行|版权|出品方?|OP|SP|Lyricist|Composer|Arranger|Producer|Co-?Producer|Executive Producer|Written by|Words by|Music by|Lyrics by|Mixed by|Mix(?:ing)? Engineer|Mastered by|Mastering Engineer|Recorded by|Recording Engineer|Vocals?|Background Vocals?|Guitars?|Bass|Drums?|Keyboards?|Piano|Strings?|Synthesizers?|Programming)\s*[:：]\s*/i;

const INSTRUMENTAL_LINE = /^(?:纯音乐[，,、\s]*请欣赏|此歌曲为没有填词的纯音乐.*)$/;

/** NetEase sometimes embeds credit metadata as JSON lines such as `{"t":0,"c":[{"tx":"作词: "}...]}`. */
const JSON_CREDIT_SHAPE = /^\{\s*"t"\s*:\s*\d+\s*,\s*"c"\s*:/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** True when `body` is a NetEase JSON credit/metadata line that must never be rendered as lyrics. */
function isJsonCreditLine(body: string): boolean {
  const t = body.trim();
  if (!t.startsWith('{')) return false;
  if (JSON_CREDIT_SHAPE.test(t)) return true;
  if (!t.endsWith('}')) return false;
  try {
    const parsed: unknown = JSON.parse(t);
    if (!isRecord(parsed)) return false;
    if (typeof parsed.t === 'number' && Array.isArray(parsed.c)) return true;
    return false;
  } catch {
    return false;
  }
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

export function splitTimestamps(line: string): { tags: string; body: string } {
  const m = /^((?:\s*\[[^\]]+\])+)(.*)$/.exec(line);
  if (!m) return { tags: '', body: line };
  return { tags: m[1], body: m[2] };
}

/**
 * Clean a NetEase LRC/YRC payload: drop credit lines (text or JSON metadata), instrumental
 * placeholders and synthetic (uniformly spaced) timestamps; fall back to plain text when no usable
 * timestamps remain.
 */
export function cleanNeteaseLyrics(raw: unknown): { synced: string; plain: string } {
  const src = typeof raw === 'string' ? raw.replace(/\r/g, '') : '';
  if (!src.trim()) return { synced: '', plain: '' };
  const kept: string[] = [];
  for (const line of src.split('\n')) {
    const { tags, body } = splitTimestamps(line);
    if (isJsonCreditLine(body)) continue;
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

/**
 * Choose between NetEase's LRC (line-timed) and YRC (word-timed) payloads. YRC is preferred when it
 * parses into word-timed lines and covers most of the LRC lines; otherwise the LRC is used. Both are
 * returned as raw text that `parseLrc` understands (YRC lines carry word timings).
 */
export function chooseNeteaseLyrics(lrcRaw: unknown, yrcRaw: unknown): { synced: string; plain: string } {
  const lrc = cleanNeteaseLyrics(lrcRaw);
  const yrc = cleanNeteaseLyrics(yrcRaw);
  if (!yrc.synced) return lrc;
  const yrcParsed = parseLrc(yrc.synced);
  if (!yrcParsed.synced || yrcParsed.lines.length === 0 || !yrcParsed.hasWordTiming) return lrc;
  if (isFakeLrc(yrcParsed)) return lrc;
  const lrcParsed = lrc.synced ? parseLrc(lrc.synced) : null;
  const lrcCount = lrcParsed && lrcParsed.synced ? lrcParsed.lines.length : 0;
  if (lrcCount > 0 && yrcParsed.lines.length < Math.ceil(lrcCount * YRC_MIN_COVERAGE)) return lrc;
  return yrc;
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

/** Ranking score before lyric lookup: shared scorer plus a stronger duration preference. */
function preRankScore(song: NeteaseSong, track: TrackInfo): number {
  let score = scoreCandidate(toCandidate(song), track);
  if (track.durationMs > 0 && song.durationMs > 0) {
    const diff = Math.abs(song.durationMs - track.durationMs);
    if (diff <= 3000) score += 6;
    else if (diff <= 8000) score += 2;
    else if (diff > 30000) score -= 15;
  }
  return score;
}

/**
 * NetEase Cloud Music lookup (the only lyrics provider):
 *  1. `/api/cloudsearch/pc` over up to four cleaned queries (songs only, limit 12)
 *  2. rank candidates by the shared scorer plus a duration-match preference, then query
 *     `/api/song/lyric/v1` for the best few until one returns usable lyrics (several NetEase
 *     entries for a song carry no lyric at all). Word-level `yrc` timing is preferred over `lrc`
 *     when it is complete enough.
 * Per-request API errors are reported as an outcome; only transport/API failures are recorded on
 * the circuit breaker.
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
    if (songs.length >= MAX_SONGS) break;
  }

  if (songs.length > 0) {
    // A synced match earns +5 in the shared scorer, so pre-rank one notch below the threshold.
    const ranked = songs
      .map((song) => ({ song, rank: preRankScore(song, track) }))
      .filter((r) => r.rank >= MATCH_THRESHOLD - 5)
      .sort((a, b) => b.rank - a.rank)
      .slice(0, MAX_LYRIC_LOOKUPS);

    for (const { song } of ranked) {
      if (ctx.signal.aborted) break;
      const params = new URLSearchParams({
        id: String(song.id),
        cp: 'false',
        lv: '1',
        kv: '1',
        tv: '0',
        yv: '1',
        ytv: '0',
        yrv: '0',
      });
      const res = await request(`${BASE}/api/song/lyric/v1?${params.toString()}`, NETEASE_TIMEOUTS.lyric);
      if (!res.ok) continue;
      const body = isRecord(res.data) ? res.data : null;
      if (body && typeof body.code === 'number' && body.code !== 200) {
        lastError = 'SERVER';
        continue;
      }
      const lrcRaw = body && isRecord(body.lrc) ? body.lrc.lyric : '';
      const yrcRaw = body && isRecord(body.yrc) ? body.yrc.lyric : '';
      const lyrics = chooseNeteaseLyrics(lrcRaw, yrcRaw);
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
