import type { LyricsPayload, LyricsProvider, TrackInfo } from '../core/lyrics/model';
import { parseLrc } from '../core/lyrics/lrc';
import { buildTrackFields } from '../core/track/normalize';
import type { TrackHints } from '../core/track/hints';
import type { CacheEntry, LyricsCache } from '../core/cache/lyricsCache';
import type { NegativeCache } from '../core/cache/negativeCache';
import type { CircuitBreaker } from './health';
import type { ApiErrorCode, FetchLike } from './providers/apiFetch';
import { fetchFromNetease } from './providers/netease';

export interface OrchestratorDeps {
  cache: LyricsCache;
  negative: NegativeCache;
  breakers: { netease: CircuitBreaker };
  fetchImpl?: FetchLike;
  now?: () => number;
  detectTimeoutMs?: number;
}

export type LyricsOutcome =
  | { ok: true; payload: LyricsPayload }
  | { ok: false; kind: 'not-found' }
  | { ok: false; kind: 'api'; code: ApiErrorCode };

export function entryToPayload(entry: CacheEntry): LyricsPayload {
  const parsed = parseLrc(entry.rawSynced || entry.rawPlain);
  const synced = entry.synced && entry.rawSynced.trim().length > 0 && parsed.synced && parsed.lines.length > 0;
  return {
    track: {
      title: entry.title,
      artist: entry.artist,
      album: entry.album,
      durationMs: 0,
      trackKey: entry.trackKey,
      provider: entry.provider,
      hasWordTiming: synced && parsed.hasWordTiming,
      synced,
    },
    rawSynced: entry.rawSynced,
    rawPlain: entry.rawPlain,
    fetchedAt: entry.cachedAt,
  };
}

function payloadFromRaw(
  provider: LyricsProvider,
  rawSynced: string,
  rawPlain: string,
  track: TrackInfo,
  fetchedAt: number,
): LyricsPayload {
  const syncedRaw = rawSynced ?? '';
  const parsed = parseLrc(syncedRaw || rawPlain);
  const synced = syncedRaw.trim().length > 0 && parsed.synced && parsed.lines.length > 0;
  return {
    track: {
      title: track.title,
      artist: track.artist,
      album: track.album,
      durationMs: track.durationMs,
      trackKey: track.trackKey,
      provider,
      hasWordTiming: synced && parsed.hasWordTiming,
      synced,
    },
    rawSynced: syncedRaw,
    rawPlain: rawPlain ?? '',
    fetchedAt,
  };
}

/**
 * Resolve lyrics for a detected track:
 *   cache (memory -> session -> local) -> negative cache -> NetEase Cloud Music (search + lyric v1
 *   with optional word-level YRC) -> persist / negative-cache.
 * On API trouble returns `{ ok: false, kind: 'api' }` so the background can schedule auto-retry; on a
 * healthy miss returns `{ ok: false, kind: 'not-found' }` and records a negative-cache entry.
 * The whole flow is bounded by a detect deadline (default 28 s) that aborts in-flight fetches.
 */
export async function getLyricsForTrack(
  hints: TrackHints,
  deps: OrchestratorDeps,
  opts: { force?: boolean } = {},
): Promise<LyricsOutcome> {
  const fields = buildTrackFields({
    title: hints.title,
    artist: hints.artist,
    album: hints.album,
    pageTitle: hints.pageTitle,
    url: hints.url,
  });
  if (!fields.cleanTitle) return { ok: false, kind: 'not-found' };

  const track: TrackInfo = {
    title: fields.title || fields.cleanTitle,
    artist: fields.artist,
    album: fields.album,
    durationMs: hints.durationMs,
    cleanTitle: fields.cleanTitle,
    cleanArtist: fields.cleanArtist,
    trackKey: fields.trackKey,
  };
  const trackKey = fields.trackKey;

  const cached = await deps.cache.get(trackKey);
  if (cached) return { ok: true, payload: entryToPayload(cached) };

  if (!opts.force && deps.negative.has(trackKey)) return { ok: false, kind: 'not-found' };

  const timeoutMs = deps.detectTimeoutMs ?? 28000;
  const ac = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ac.abort();
  }, timeoutMs);
  const signal = ac.signal;
  const now = deps.now ?? (() => Date.now());

  try {
    if (!deps.breakers.netease.allow()) {
      // Degraded: serve a fuzzy cache hit if one exists; otherwise report an API error so the
      // background retries once the circuit breaker cools down.
      const fuzzy = await deps.cache.fuzzyGet(trackKey);
      if (fuzzy) return { ok: true, payload: entryToPayload(fuzzy) };
      return { ok: false, kind: 'api', code: 'SERVER' };
    }

    const rawTitle = fields.title || fields.cleanTitle;
    const rawArtist = fields.artist;
    const ne = await fetchFromNetease(track, rawTitle, rawArtist, {
      signal,
      breaker: deps.breakers.netease,
      fetchImpl: deps.fetchImpl,
    });
    if (signal.aborted) return { ok: false, kind: 'api', code: timedOut ? 'TIMEOUT' : 'ABORTED' };
    if (ne.ok) {
      const payload = payloadFromRaw(ne.result.provider, ne.result.rawSynced, ne.result.rawPlain, track, now());
      if (payload.track.synced || payload.rawPlain.trim().length > 0) {
        await deps.cache.set({
          trackKey,
          title: payload.track.title,
          artist: payload.track.artist,
          album: payload.track.album,
          provider: payload.track.provider,
          synced: payload.track.synced,
          rawSynced: ne.result.rawSynced,
          rawPlain: ne.result.rawPlain,
        });
        return { ok: true, payload };
      }
    } else if (ne.kind === 'api') {
      return { ok: false, kind: 'api', code: ne.code };
    }

    await deps.negative.set(trackKey);
    return { ok: false, kind: 'not-found' };
  } finally {
    clearTimeout(timer);
  }
}
