import type { TrackInfo } from '../../core/lyrics/model';
import { firstArtist } from '../../core/track/normalize';

function dedupe(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const q of list) {
    const k = q.trim().replace(/\s+/g, ' ').toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(q.trim().replace(/\s+/g, ' '));
  }
  return out;
}

/**
 * Search queries for provider /api/search, ordered from most to least specific:
 * [artist title, title artist, firstArtist title, title, rawQuery, pageTitle].
 */
export function buildQueries(track: TrackInfo, rawQuery?: string, pageTitle?: string): string[] {
  const list: string[] = [];
  const artist = track.cleanArtist || track.artist;
  const title = track.cleanTitle || track.title;
  if (artist && title) {
    list.push(`${artist} ${title}`);
    list.push(`${title} ${artist}`);
    const fa = firstArtist(artist);
    if (fa && fa.toLowerCase() !== artist.toLowerCase()) list.push(`${fa} ${title}`);
  }
  if (title) list.push(title);
  if (rawQuery) list.push(rawQuery);
  if (pageTitle) list.push(pageTitle);
  return dedupe(list).slice(0, 6);
}
