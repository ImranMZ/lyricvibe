import { cleanLine, textOf, type DomHintResult } from './types';
import { parseSpotifyPageTitle } from './parseTitle';

export function readSpotify(doc: Document): DomHintResult {
  let title = textOf(doc, '[data-testid="context-item-info-title"]');
  if (!title) {
    title = textOf(doc, '[data-testid="now-playing-widget"] [data-testid="context-item-link"]');
  }
  if (!title) {
    title = textOf(doc, '[data-testid="nowplaying-track-link"]');
  }

  let artist = '';
  try {
    const artistsEl = doc.querySelector('[data-testid="context-item-info-artists"]');
    if (artistsEl) {
      const links = Array.from(artistsEl.querySelectorAll('a'))
        .map((a) => cleanLine(a.textContent ?? ''))
        .filter(Boolean);
      artist = links.length > 0 ? links.join(', ') : cleanLine(artistsEl.textContent ?? '');
    }
  } catch {
    // ignore
  }
  if (!artist) {
    try {
      const widget = doc.querySelector('[data-testid="now-playing-widget"]');
      if (widget) {
        const artistLink = widget.querySelector('a[href*="/artist/"]');
        artist = cleanLine(artistLink?.textContent ?? '');
      }
    } catch {
      // ignore
    }
  }

  let album = '';
  try {
    const widget = doc.querySelector('[data-testid="now-playing-widget"]');
    if (widget && title) {
      const links = Array.from(widget.querySelectorAll('a[href*="/album/"]'))
        .map((a) => cleanLine(a.textContent ?? ''))
        .filter((t) => t && t !== title && t !== artist);
      if (links.length > 0) album = links[0];
    }
  } catch {
    // ignore
  }

  let artworkUrl = '';
  try {
    const img = doc.querySelector('[data-testid="cover-art-image"]') as HTMLImageElement | null;
    artworkUrl = img?.src ?? '';
    if (!artworkUrl) {
      const widgetImg = doc.querySelector('[data-testid="now-playing-widget"] img') as HTMLImageElement | null;
      artworkUrl = widgetImg?.src ?? '';
    }
  } catch {
    // ignore
  }

  if (!title) {
    const parsed = parseSpotifyPageTitle(cleanLine(doc.title));
    if (parsed) {
      title = parsed.title;
      artist = artist || parsed.artist;
    }
  }

  return { title, artist, album, artworkUrl };
}
