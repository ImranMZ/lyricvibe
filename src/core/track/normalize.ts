export interface TrackMetaSource {
  title?: string;
  artist?: string;
  album?: string;
}

const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/g;

export function normalizeText(input: string): string {
  return (input ?? '')
    .normalize('NFKC')
    .replace(ZERO_WIDTH, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const NOISE_BRACKETS =
  /\s*[([{]\s*(?:official\s*(?:music\s*)?(?:video|audio|lyric(?:s)?\s*video)?|music\s*video|lyric(?:s)?\s*video|lyrics?|visuali[sz]er|hd|4k|1080p|m\/v|video\s*oficial|audio\s*oficial|remaster(?:ed)?(?:\s*\d{4})?|live(?:\s+at[^)\]]*)?|explicit|clean|mono|stereo|single\s*version|album\s*version|radio\s*edit|official)\s*[)\]}]/gi;

const FEAT_BRACKETS = /\s*[([{]\s*(?:feat\.?|ft\.?|featuring|with)\s+[^)\]]*[)\]}]/gi;

const TOPIC_SUFFIX = /\s*-\s*topic\s*$/i;

export function cleanTitle(title: string): string {
  let t = normalizeText(title);
  t = t.replace(FEAT_BRACKETS, '');
  t = t.replace(NOISE_BRACKETS, '');
  // Trailing " - Official Video" style suffix without brackets.
  t = t.replace(/\s+-\s+(?:official\s*(?:music\s*)?(?:video|audio)|lyric(?:s)?\s*video|visuali[sz]er)\s*$/i, '');
  t = normalizeText(t).replace(/^[-–—\s]+|[-–—\s]+$/g, '');
  return t;
}

export function cleanArtist(artist: string): string {
  let a = normalizeText(artist);
  a = a.replace(TOPIC_SUFFIX, '');
  a = a.replace(FEAT_BRACKETS, '');
  a = a.replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.*$/i, '');
  return normalizeText(a);
}

/** Split a comma / ampersand / "x" separated artist list and return the first non-empty entry. */
export function firstArtist(artist: string): string {
  const cleaned = cleanArtist(artist);
  const parts = cleaned.split(/\s*(?:,|&|\/|\s+x\s+|\s+and\s+)\s*/i).map((p) => p.trim());
  return parts.find(Boolean) || cleaned;
}

/** Split "Artist - Title" style strings only when the separator is unambiguous. */
export function splitArtistTitle(raw: string): { artist: string; title: string } | null {
  const s = normalizeText(raw);
  for (const sep of [' - ', ' – ', ' — ', ' – ', ' ~ ']) {
    const idx = s.indexOf(sep);
    if (idx <= 0) continue;
    if (s.indexOf(sep, idx + sep.length) !== -1) continue;
    const left = s.slice(0, idx).trim();
    const right = s.slice(idx + sep.length).trim();
    if (left && right) return { artist: left, title: right };
  }
  return null;
}

/** Lowercase, diacritic-free, punctuation-free key fragment. */
export function normalizeKey(text: string): string {
  return normalizeText(text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function makeTrackKey(artist: string, title: string): string {
  return `${normalizeKey(cleanArtist(artist))}|${normalizeKey(cleanTitle(title))}`;
}

function baseName(url: string): string {
  try {
    const u = new URL(url);
    return (u.hostname + u.pathname).replace(/\/+$/, '').toLowerCase();
  } catch {
    return '';
  }
}

export interface HintsLike {
  title?: string;
  artist?: string;
  album?: string;
  pageTitle?: string;
  url?: string;
  durationMs?: number;
}

/**
 * Build cleaned lookup fields from detected hints. Falls back to parsing the page title when
 * metadata is incomplete.
 */
export function buildTrackFields(hints: HintsLike): {
  title: string;
  artist: string;
  album: string;
  cleanTitle: string;
  cleanArtist: string;
  trackKey: string;
} {
  let title = normalizeText(hints.title ?? '');
  let artist = normalizeText(hints.artist ?? '');
  const album = normalizeText(hints.album ?? '');
  const page = normalizeText(hints.pageTitle ?? '');

  if (!title) {
    const host = baseName(hints.url ?? '');
    let parsed = splitArtistTitle(page);
    let rest = page;
    if (host.includes('youtube.com')) rest = page.replace(/\s*-\s*YouTube\s*$/i, '');
    if (!parsed) parsed = splitArtistTitle(rest);
    if (parsed) {
      artist = artist || parsed.artist;
      title = parsed.title;
    } else {
      // No "Artist - Title" separator: keep the page title as the last-resort title.
      title = rest;
    }
  } else if (!artist && page) {
    const parsed = splitArtistTitle(page);
    // "Artist - Title" or "Title - Artist": only trust if one side matches the known title.
    const normTitle = normalizeKey(cleanTitle(title));
    if (parsed && normalizeKey(cleanTitle(parsed.title)) === normTitle) artist = parsed.artist;
  }

  const ct = cleanTitle(title);
  const ca = cleanArtist(artist);
  return {
    title: normalizeText(title),
    artist: normalizeText(artist),
    album,
    cleanTitle: ct,
    cleanArtist: ca,
    trackKey: makeTrackKey(artist, title),
  };
}
