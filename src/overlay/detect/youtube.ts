import { cleanArtist } from '../../core/track/normalize';
import { cleanLine, textOf, type DomHintResult } from './types';
import { parseArtistTitle, stripSiteSuffix } from './parseTitle';

export function readYoutube(doc: Document): DomHintResult {
  let title =
    textOf(doc, 'ytd-watch-metadata h1 yt-formatted-string') ||
    textOf(doc, '#title h1 yt-formatted-string') ||
    textOf(doc, 'h1.title yt-formatted-string') ||
    textOf(doc, '#title h1');
  let artist =
    textOf(doc, '#owner #channel-name a') ||
    textOf(doc, '#owner yt-formatted-string') ||
    textOf(doc, 'ytd-channel-name a');
  if (artist) artist = cleanArtist(artist.replace(/\s*-\s*Topic\s*$/i, ''));

  if (!title) {
    const page = cleanLine(doc.title).replace(/\s*-\s*YouTube\s*$/i, '');
    const parsed = parseArtistTitle(page);
    if (parsed) {
      title = parsed.title;
      artist = artist || parsed.artist;
    } else {
      title = stripSiteSuffix(page);
    }
  }

  let artworkUrl = '';
  try {
    const og = doc.querySelector('meta[property="og:image"]');
    artworkUrl = og?.getAttribute('content') ?? '';
  } catch {
    // ignore
  }
  return { title, artist, album: '', artworkUrl };
}
