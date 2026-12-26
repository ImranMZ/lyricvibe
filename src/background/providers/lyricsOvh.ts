import type { TrackInfo } from '../../core/lyrics/model';
import { firstArtist } from '../../core/track/normalize';
import type { ApiErrorCode } from './apiFetch';
import { fetchJson } from './apiFetch';
import type { ProviderContext, ProviderOutcome } from './types';

export const OVH_TIMEOUT_MS = 6000;

/** Clean the plain-text lyrics returned by lyrics.ovh; returns '' when unusable. */
export function cleanOvhLyrics(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const lines = raw
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter(
      (l) =>
        l.length > 0 &&
        !/^paroles de la chanson .* par .*/i.test(l) &&
        !/^lyrics by/i.test(l) &&
        !/^submit corrections/i.test(l),
    );
  // Collapse consecutive short repeated lines that lyrics.ovh sometimes duplicates.
  const out: string[] = [];
  for (const l of lines) {
    if (out.length >= 2 && out[out.length - 1] === l && out[out.length - 2] === l) continue;
    out.push(l);
  }
  const text = out.join('\n').trim();
  if (text.length < 30) return '';
  const words = text.toLowerCase().replace(/[^a-z\s]/g, '').trim();
  if (words === 'instrumental') return '';
  return text;
}

/**
 * Plain-lyrics fallback via lyrics.ovh. Tries cleaned artist/title, first artist, then raw metadata.
 * Any non-404 API error is reported as `api` (never cached as a miss).
 */
export async function fetchFromLyricsOvh(
  track: TrackInfo,
  rawTitle: string,
  rawArtist: string,
  ctx: ProviderContext,
): Promise<ProviderOutcome> {
  const pairs: Array<[string, string]> = [];
  const push = (a: string, b: string) => {
    const artist = a.trim();
    const title = b.trim();
    if (!artist || !title) return;
    if (!pairs.some((p) => p[0] === artist && p[1] === title)) pairs.push([artist, title]);
  };
  push(track.cleanArtist, track.cleanTitle);
  push(firstArtist(track.cleanArtist), track.cleanTitle);
  push(rawArtist, rawTitle);

  let lastError: ApiErrorCode | null = null;
  for (const [artist, title] of pairs) {
    if (ctx.signal.aborted) return { ok: false, kind: 'api', code: 'ABORTED' };
    const url = `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`;
    const res = await fetchJson<{ lyrics?: string }>(url, {
      timeoutMs: OVH_TIMEOUT_MS,
      signal: ctx.signal,
      fetchImpl: ctx.fetchImpl,
    });
    if (res.ok) {
      ctx.breaker?.recordSuccess();
      const plain = cleanOvhLyrics(res.data?.lyrics);
      if (plain) {
        return {
          ok: true,
          result: {
            provider: 'lyrics.ovh',
            rawSynced: '',
            rawPlain: plain,
            trackName: track.title,
            artistName: track.artist,
            albumName: track.album,
            matchScore: 0,
          },
        };
      }
    } else if (res.error !== 'ABORTED' && res.error !== 'NOT_FOUND') {
      lastError = res.error;
      ctx.breaker?.recordFailure(res.error);
    }
  }
  if (lastError) return { ok: false, kind: 'api', code: lastError };
  return { ok: false, kind: 'not-found' };
}
