import type { TrackInfo } from '../../core/lyrics/model';
import { parseLrc } from '../../core/lyrics/lrc';
import { isFakeLrc } from '../../core/lyrics/fakeLrc';
import type { ApiErrorCode } from './apiFetch';
import { fetchJson } from './apiFetch';
import { buildQueries } from './queries';
import { pickBestCandidate, scoreCandidate, type ScoreCandidate } from './scoring';
import type { ProviderContext, ProviderOutcome, ProviderResult } from './types';

const BASE = 'https://lrclib.net/api';

export const LRCLIB_TIMEOUTS = {
  cached: 4000,
  get: 10000,
  search: 8000,
} as const;

interface LrclibRecord extends ScoreCandidate {
  id?: number;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function asRecord(v: unknown): LrclibRecord | null {
  if (!isRecord(v)) return null;
  if (typeof v.trackName !== 'string' && typeof v.id !== 'number') return null;
  return v as LrclibRecord;
}

function hasLyrics(rec: LrclibRecord): boolean {
  return text(rec.syncedLyrics).length > 0 || text(rec.plainLyrics).length > 0;
}

/**
 * Convert a provider record into a usable result. Rejects instrumentals, fake synced LRC (uniform
 * synthetic timestamps) and records without any lyrics.
 */
function buildResult(rec: LrclibRecord, track: TrackInfo): ProviderResult | null {
  if (rec.instrumental === true) return null;
  if (rec.isFakeLRC === true) return null;
  let synced = text(rec.syncedLyrics);
  const plain = text(rec.plainLyrics);
  if (synced) {
    const parsed = parseLrc(synced);
    if (!parsed.synced || parsed.lines.length === 0) synced = '';
    else if (isFakeLrc(parsed)) synced = '';
  }
  if (!synced && !plain) return null;
  const matchScore = score(rec, synced, plain, track);
  return {
    provider: 'LRCLIB',
    rawSynced: synced,
    rawPlain: plain,
    trackName: text(rec.trackName) || track.title,
    artistName: text(rec.artistName) || track.artist,
    albumName: text(rec.albumName),
    matchScore,
  };
}

function score(rec: LrclibRecord, synced: string, plain: string, track: TrackInfo): number {
  // Delegate to the shared scorer after stripping fake/empty lyric fields.
  const cleanRec: ScoreCandidate = {
    ...rec,
    syncedLyrics: synced || null,
    plainLyrics: plain || null,
    instrumental: rec.instrumental,
    isFakeLRC: false,
  };
  return scoreCandidate(cleanRec, track);
}

/**
 * LRCLIB lookup pipeline:
 *  1. exact `/api/get-cached` (if duration known) in parallel with `/api/get`
 *  2. exact retry with raw (uncleaned) metadata when it differs
 *  3. `/api/search` over deduped cleaned queries, score candidates, hydrate via `/api/get/{id}` if needed
 * Per-request errors are returned as an outcome (never stored globally); the circuit breaker is only
 * informed about transport/API failures.
 */
export async function fetchFromLrclib(
  track: TrackInfo,
  rawTitle: string,
  rawArtist: string,
  ctx: ProviderContext,
): Promise<ProviderOutcome> {
  let lastError: ApiErrorCode | null = null;
  let best: ProviderResult | null = null;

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

  const offer = (raw: unknown, minScore: number): boolean => {
    const rec = asRecord(raw);
    if (!rec) return false;
    const result = buildResult(rec, track);
    if (!result || result.matchScore < minScore) return false;
    if (!best || result.matchScore > best.matchScore) best = result;
    return true;
  };

  const exactParams = (title: string, artist: string): URLSearchParams => {
    const params = new URLSearchParams({ track_name: title, artist_name: artist });
    if (track.album) params.set('album_name', track.album);
    if (track.durationMs > 0) params.set('duration', String(Math.round(track.durationMs / 1000)));
    return params;
  };

  const tryExact = async (title: string, artist: string): Promise<void> => {
    if (!title || !artist) return;
    const params = exactParams(title, artist);
    const getUrl = `${BASE}/get?${params.toString()}`;
    if (track.durationMs > 0) {
      const [cached, full] = await Promise.all([
        request(`${BASE}/get-cached?${params.toString()}`, LRCLIB_TIMEOUTS.cached),
        request(getUrl, LRCLIB_TIMEOUTS.get),
      ]);
      if (cached.ok) offer(cached.data, 45);
      if (full.ok) offer(full.data, 45);
    } else if (!ctx.signal.aborted) {
      const full = await request(getUrl, LRCLIB_TIMEOUTS.get);
      if (full.ok) offer(full.data, 45);
    }
  };

  const cleanArtist = track.cleanArtist || track.artist;
  const cleanTitle = track.cleanTitle || track.title;
  await tryExact(cleanTitle, cleanArtist);

  if (!best && (rawTitle !== cleanTitle || rawArtist !== cleanArtist) && !ctx.signal.aborted) {
    await tryExact(rawTitle, rawArtist);
  }

  if (!best && !ctx.signal.aborted) {
    const collected: LrclibRecord[] = [];
    const seen = new Set<string>();
    const queries = buildQueries(track, `${rawArtist} ${rawTitle}`.trim());
    for (let i = 0; i < queries.length && i < 4; i++) {
      if (ctx.signal.aborted) break;
      let url: string;
      if (i === 0 && cleanTitle && cleanArtist) {
        url = `${BASE}/search?${new URLSearchParams({ track_name: cleanTitle, artist_name: cleanArtist })}`;
      } else {
        url = `${BASE}/search?${new URLSearchParams({ q: queries[i] })}`;
      }
      const res = await request(url, LRCLIB_TIMEOUTS.search);
      if (res.ok && Array.isArray(res.data)) {
        for (const item of res.data) {
          const rec = asRecord(item);
          if (!rec) continue;
          const key = rec.id !== undefined ? `id:${rec.id}` : `${rec.trackName}|${rec.artistName}`;
          if (seen.has(key)) continue;
          seen.add(key);
          collected.push(rec);
        }
      }
      if (collected.length >= 10 && i >= 1) break;
    }

    if (collected.length > 0) {
      const usable = collected.filter((r) => r.instrumental !== true && r.isFakeLRC !== true);
      const picked = pickBestCandidate(usable, track);
      if (picked) {
        let rec = picked.candidate;
        if (!hasLyrics(rec) && rec.id !== undefined && !ctx.signal.aborted) {
          const hydrated = await request(`${BASE}/get/${rec.id}`, LRCLIB_TIMEOUTS.get);
          const hydratedRec = hydrated.ok ? asRecord(hydrated.data) : null;
          if (hydratedRec) rec = hydratedRec;
        }
        const raw = rec as unknown;
        offer(raw, 55);
      }
    }
  }

  if (best) return { ok: true, result: best };
  if (lastError) return { ok: false, kind: 'api', code: lastError };
  if (ctx.signal.aborted) return { ok: false, kind: 'api', code: 'ABORTED' };
  return { ok: false, kind: 'not-found' };
}
