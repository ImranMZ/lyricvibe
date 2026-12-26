import { splitArtistTitle } from '../../core/track/normalize';

const SITE_SUFFIX =
  /\s*[-–—|•]\s*(?:YouTube Music|YouTube|Spotify(?: - Web Player)?|SoundCloud|Official Site|Home)\s*$/i;

/** Remove a trailing site name from a document.title-style string. */
export function stripSiteSuffix(raw: string): string {
  let s = (raw ?? '').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i++) {
    const next = s.replace(SITE_SUFFIX, '').trim();
    if (next === s) break;
    s = next;
  }
  return s;
}

/** Split "Artist - Title" only when exactly one unambiguous separator is present. */
export function parseArtistTitle(raw: string): { artist: string; title: string } | null {
  const s = stripSiteSuffix(raw);
  return splitArtistTitle(s);
}

/** Parse common Spotify document titles: "Title - song and lyrics by Artist | Spotify". */
export function parseSpotifyPageTitle(raw: string): { artist: string; title: string } | null {
  const s = (raw ?? '').replace(/\s+/g, ' ').trim();
  const m = /^(.*?)\s+-\s+(?:song|single|album)(?:\s+and\s+lyrics)?\s+by\s+(.+?)(?:\s*\|\s*Spotify)?$/i.exec(s);
  if (!m) return parseArtistTitle(s);
  const title = m[1].replace(/\s*[|•].*$/, '').trim();
  const artist = m[2].trim();
  if (!title || !artist) return null;
  return { artist, title };
}
