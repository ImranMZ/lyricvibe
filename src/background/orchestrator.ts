import type { LyricsPayload, LyricsProvider, TrackInfo } from '../core/lyrics/model';
import { parseLrc } from '../core/lyrics/lrc';
import { buildTrackFields } from '../core/track/normalize';
import type { TrackHints } from '../core/track/hints';
import type { CacheEntry, LyricsCache } from '../core/cache/lyricsCache';
import type { NegativeCache } from '../core/cache/negativeCache';
import type { CircuitBreaker } from './health';
import type { ApiErrorCode, FetchLike } from './providers/apiFetch';
import { fetchFromLrclib } from './providers/lrclib';
import { fetchFromLyricsOvh } from './providers/lyricsOvh';
import { fetchFromNetease } from './providers/netease';

export interface OrchestratorDeps {
  cache: LyricsCache;
  negative: NegativeCache;
  breakers: { lrclib: CircuitBreaker; ovh: CircuitBreaker; netease: CircuitBreaker };
  fetchImpl?: FetchLike;
  now?: () => number;
  detectTimeoutMs?: number;
  /** Whether the optional NetEase third provider may be queried (mirrors the settings toggle). */
  neteaseEnabled?: boolean;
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
 *   cache (memory -> session -> local) -> negative cache -> LRCLIB -> NetEase (when enabled) ->
 *   lyrics.ovh (plain fallback) -> persist/negative-cache.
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
  let lastError: ApiErrorCode | null = null;

  try {
    if (!deps.breakers.lrclib.allow()) {
      const fuzzy = await deps.cache.fuzzyGet(trackKey);
      if (fuzzy) return { ok: true, payload: entryToPayload(fuzzy) };
      return { ok: false, kind: 'api', code: 'SERVER' };
    }

    const rawTitle = fields.title || fields.cleanTitle;
    const rawArtist = fields.artist;
    const lr = await fetchFromLrclib(track, rawTitle, rawArtist, {
      signal,
      breaker: deps.breakers.lrclib,
      fetchImpl: deps.fetchImpl,
    });
    if (signal.aborted) return { ok: false, kind: 'api', code: timedOut ? 'TIMEOUT' : 'ABORTED' };
    if (lr.ok) {
      const payload = payloadFromRaw(lr.result.provider, lr.result.rawSynced, lr.result.rawPlain, track, now());
      await deps.cache.set({
        trackKey,
        title: payload.track.title,
        artist: payload.track.artist,
        album: payload.track.album,
        provider: payload.track.provider,
        synced: payload.track.synced,
        rawSynced: lr.result.rawSynced,
        rawPlain: lr.result.rawPlain,
      });
      if (payload.track.synced || payload.rawPlain.trim().length > 0) return { ok: true, payload };
    } else if (lr.kind === 'api') {
      lastError = lr.code;
    }

    if (deps.neteaseEnabled !== false && deps.breakers.netease.allow()) {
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
        lastError = ne.code;
      }
    }

    if (deps.breakers.ovh.allow()) {
      const ovh = await fetchFromLyricsOvh(track, rawTitle, rawArtist, {
        signal,
        breaker: deps.breakers.ovh,
        fetchImpl: deps.fetchImpl,
      });
      if (signal.aborted) return { ok: false, kind: 'api', code: timedOut ? 'TIMEOUT' : 'ABORTED' };
      if (ovh.ok) {
        const payload = payloadFromRaw(ovh.result.provider, ovh.result.rawSynced, ovh.result.rawPlain, track, now());
        if (payload.track.synced || payload.rawPlain.trim().length > 0) {
          await deps.cache.set({
            trackKey,
            title: payload.track.title,
            artist: payload.track.artist,
            album: payload.track.album,
            provider: payload.track.provider,
            synced: payload.track.synced,
            rawSynced: ovh.result.rawSynced,
            rawPlain: ovh.result.rawPlain,
          });
          return { ok: true, payload };
        }
      } else if (ovh.kind === 'api' && !lastError) {
        lastError = ovh.code;
      }
    }

    if (lastError) return { ok: false, kind: 'api', code: lastError };
    await deps.negative.set(trackKey);
    return { ok: false, kind: 'not-found' };
  } finally {
    clearTimeout(timer);
  }
}
