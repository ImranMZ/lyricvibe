import { cleanLine, textOf, type DomHintResult } from './types';
import { parseArtistTitle, stripSiteSuffix } from './parseTitle';

export function readSoundcloud(doc: Document): DomHintResult {
  let workTitle = textOf(doc, '.playbackSoundBadge__titleLink');
  let artist = textOf(doc, '.playbackSoundBadge__lightLink');
  const titleAttr = doc.querySelector('.playbackSoundBadge__titleLink')?.getAttribute('title')?.trim() ?? '';
  const full = titleAttr || workTitle;

  // The badge sometimes stores "Artist - Song" in the title/attribute pair.
  const parsed = parseArtistTitle(full);
  if (parsed) {
    if (!artist) artist = parsed.artist;
    workTitle = parsed.title;
  }
  if (!workTitle) {
    const stripped = stripSiteSuffix(cleanLine(doc.title))
      .replace(/^Stream\s+/i, '')
      .replace(/\s+by\s+[^|]+$/i, '')
      .trim();
    const pageParsed = parseArtistTitle(stripped);
    if (pageParsed) {
      workTitle = pageParsed.title;
      artist = artist || pageParsed.artist;
    } else {
      workTitle = stripped;
    }
  }
  if (artist) artist = cleanLine(artist.replace(/^by\s+/i, ''));

  let artworkUrl = '';
  try {
    const img = doc.querySelector('.playbackSoundBadge__artwork img, .playbackSoundBadge img') as HTMLImageElement | null;
    artworkUrl = img?.src ?? '';
  } catch {
    // ignore
  }
  return { title: workTitle, artist, album: '', artworkUrl };
}
