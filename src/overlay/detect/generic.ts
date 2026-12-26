import { cleanLine, textOf, type DomHintResult } from './types';
import { parseArtistTitle } from './parseTitle';

interface JsonLdMusic {
  '@type'?: string | string[];
  name?: string;
  byArtist?: unknown;
  inAlbum?: unknown;
  image?: unknown;
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : v ? [v] : [];
}

function nameOf(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (v && typeof v === 'object') {
    const n = (v as { name?: unknown }).name;
    if (typeof n === 'string') return n.trim();
  }
  return '';
}

function imageUrl(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object') {
    const u = (v as { url?: unknown }).url;
    if (typeof u === 'string') return u;
  }
  return '';
}

function findMusicRecording(node: unknown, depth = 0): JsonLdMusic | null {
  if (!node || depth > 5) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findMusicRecording(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof node !== 'object') return null;
  const obj = node as Record<string, unknown>;
  const type = obj['@type'];
  const types = asArray(type);
  if (types.some((t) => typeof t === 'string' && t.toLowerCase() === 'musicrecording')) {
    return obj as JsonLdMusic;
  }
  if (Array.isArray(obj['@graph'])) return findMusicRecording(obj['@graph'], depth + 1);
  return null;
}

export function readGeneric(doc: Document): DomHintResult {
  let title = '';
  let artist = '';
  let album = '';
  let artworkUrl = '';

  // JSON-LD MusicRecording is the most structured generic signal.
  try {
    for (const script of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
      try {
        const data: unknown = JSON.parse(script.textContent ?? '');
        const rec = findMusicRecording(data);
        if (rec) {
          title = cleanLine(rec.name ?? '');
          const artistObj = asArray(rec.byArtist)[0];
          artist = nameOf(artistObj);
          album = nameOf(rec.inAlbum);
          artworkUrl = imageUrl(rec.image);
          if (title) break;
        }
      } catch {
        // ignore malformed JSON-LD blocks
      }
    }
  } catch {
    // ignore
  }

  if (!title) {
    const ogTitle = textOf(doc, 'meta[property="og:title"]');
    const metaTitle = attrMeta(doc, 'meta[name="title"]');
    const metaAuthor = attrMeta(doc, 'meta[name="author"]');
    const raw = cleanLine(doc.title) || ogTitle || metaTitle;
    const parsed = parseArtistTitle(raw);
    if (parsed) {
      title = parsed.title;
      artist = parsed.artist;
    } else {
      title = ogTitle || raw;
      artist = metaAuthor || '';
    }
  }

  if (!title) {
    // Do not detect every text page on the web: only emit when media or title metadata exists.
    const hasMedia = !!doc.querySelector('video, audio');
    if (hasMedia) title = parseArtistTitle(cleanLine(doc.title))?.title ?? cleanLine(doc.title);
  }
  const parsedTitle = parseArtistTitle(title);
  if (parsedTitle && !artist) {
    title = parsedTitle.title;
    artist = parsedTitle.artist;
  }
  return { title, artist, album, artworkUrl };
}

function attrMeta(doc: Document, selector: string): string {
  try {
    return (doc.querySelector(selector)?.getAttribute('content') ?? '').trim();
  } catch {
    return '';
  }
}
