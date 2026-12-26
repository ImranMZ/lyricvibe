import { cleanLine, textOf, type DomHintResult } from './types';
import { parseArtistTitle, stripSiteSuffix } from './parseTitle';

export function readYoutubeMusic(doc: Document): DomHintResult {
  const pageTitle = cleanLine(doc.title);
  let title = textOf(doc, '.title.ytmusic-player-bar');
  if (!title) title = textOf(doc, 'ytmusic-player-bar .title');
  let artist = '';
  let album = '';
  try {
    const byline = doc.querySelector('.byline.ytmusic-player-bar');
    if (byline) {
      const links = Array.from(byline.querySelectorAll('a'))
        .map((a) => cleanLine(a.textContent ?? ''))
        .filter(Boolean);
      if (links.length > 0) artist = links[0];
      if (links.length > 1) album = links[1];
      if (!artist) {
        artist = cleanLine(byline.textContent ?? '')
          .split('•')[0]
          .trim();
      }
    }
  } catch {
    // ignore malformed DOM
  }
  let artworkUrl = '';
  try {
    const img = doc.querySelector('.image.ytmusic-player-bar') as HTMLImageElement | null;
    artworkUrl = img?.src ?? '';
    if (!artworkUrl) {
      const art = doc.querySelector('ytmusic-player-bar img') as HTMLImageElement | null;
      artworkUrl = art?.src ?? '';
    }
    if (!artworkUrl) {
      const og = doc.querySelector('meta[property="og:image"]');
      artworkUrl = og?.getAttribute('content') ?? '';
    }
  } catch {
    // ignore
  }

  if (!title) {
    const parsed = parseArtistTitle(pageTitle.replace(/\s*-\s*YouTube Music\s*$/i, ''));
    if (parsed) {
      artist = artist || parsed.artist;
      title = parsed.title;
    } else {
      const stripped = stripSiteSuffix(pageTitle);
      if (stripped && !/^YouTube Music$/i.test(stripped)) title = stripped;
    }
  }

  return { title, artist, album, artworkUrl };
}
