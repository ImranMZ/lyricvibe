import { describe, expect, it } from 'vitest';
import { detectPlatform, platformDebounceMs } from '../../src/core/platform';
import {
  buildTrackFields,
  cleanArtist,
  cleanTitle,
  firstArtist,
  makeTrackKey,
  normalizeKey,
  normalizeText,
  splitArtistTitle,
} from '../../src/core/track/normalize';

describe('normalizeText', () => {
  it('normalizes unicode, removes zero-width characters and collapses whitespace', () => {
    expect(normalizeText('  Hello\u200b   world\ufeff ')).toBe('Hello world');
  });

  it('returns an empty string for nullish input', () => {
    expect(normalizeText(undefined as unknown as string)).toBe('');
  });
});

describe('cleanTitle', () => {
  it('strips bracketed noise suffixes', () => {
    expect(cleanTitle('Song (Official Video)')).toBe('Song');
    expect(cleanTitle('Song [Official Music Video]')).toBe('Song');
    expect(cleanTitle('Song (Lyric Video)')).toBe('Song');
    expect(cleanTitle('Song (Official Audio)')).toBe('Song');
    expect(cleanTitle('Song (Remastered 2011)')).toBe('Song');
    expect(cleanTitle('Song (HD)')).toBe('Song');
    expect(cleanTitle('Song (Live at Wembley)')).toBe('Song');
    expect(cleanTitle('Song (Single Version)')).toBe('Song');
    expect(cleanTitle('Song (Radio Edit)')).toBe('Song');
  });

  it('strips bracketed feature credits', () => {
    expect(cleanTitle('Song (feat. Someone)')).toBe('Song');
    expect(cleanTitle('Song [ft. Someone Else]')).toBe('Song');
    expect(cleanTitle('Song (with The Band)')).toBe('Song');
  });

  it('strips trailing dash noise without brackets', () => {
    expect(cleanTitle('Song - Official Video')).toBe('Song');
    expect(cleanTitle('Song - Lyric Video')).toBe('Song');
    expect(cleanTitle('Song - Official Music Video')).toBe('Song');
    expect(cleanTitle('Song - Visualizer')).toBe('Song');
  });

  it('keeps meaningful title punctuation and words', () => {
    expect(cleanTitle('What?! (Live)')).toBe('What?!');
    expect(cleanTitle('A - B')).toBe('A - B');
    expect(cleanTitle('  Song  ')).toBe('Song');
  });
});

describe('cleanArtist', () => {
  it('strips the - Topic suffix', () => {
    expect(cleanArtist('Some Artist - Topic')).toBe('Some Artist');
  });

  it('strips feature credits and trailing feat credits', () => {
    expect(cleanArtist('Artist (feat. Other)')).toBe('Artist');
    expect(cleanArtist('Artist feat. Other')).toBe('Artist');
    expect(cleanArtist('Artist ft. Other')).toBe('Artist');
    expect(cleanArtist('Artist featuring Other')).toBe('Artist');
  });

  it('keeps multi-artist credit lists intact', () => {
    expect(cleanArtist('Artist A & Artist B')).toBe('Artist A & Artist B');
    expect(cleanArtist('Artist A, Artist B')).toBe('Artist A, Artist B');
  });
});

describe('firstArtist', () => {
  it('returns the first entry from credit lists', () => {
    expect(firstArtist('Artist A & Artist B')).toBe('Artist A');
    expect(firstArtist('Artist A, Artist B')).toBe('Artist A');
    expect(firstArtist('Artist A / Artist B')).toBe('Artist A');
    expect(firstArtist('Artist A x Artist B')).toBe('Artist A');
    expect(firstArtist('Artist A and Artist B')).toBe('Artist A');
    expect(firstArtist('Solo Act')).toBe('Solo Act');
  });

  it('cleans before splitting', () => {
    expect(firstArtist('Artist A feat. X & Artist B')).toBe('Artist A');
    expect(firstArtist('Artist - Topic')).toBe('Artist');
  });
});

describe('splitArtistTitle', () => {
  it('splits unambiguous "Artist - Title" strings', () => {
    expect(splitArtistTitle('Artist - Title')).toEqual({ artist: 'Artist', title: 'Title' });
    expect(splitArtistTitle('Artist \u2013 Title')).toEqual({ artist: 'Artist', title: 'Title' });
    expect(splitArtistTitle('Artist \u2014 Title')).toEqual({ artist: 'Artist', title: 'Title' });
  });

  it('returns null when there is no separator, it is leading, or it appears twice', () => {
    expect(splitArtistTitle('Just a Title')).toBeNull();
    expect(splitArtistTitle(' - Leading')).toBeNull();
    expect(splitArtistTitle('A - B - C')).toBeNull();
    expect(splitArtistTitle('A - ')).toBeNull();
  });
});

describe('normalizeKey and makeTrackKey', () => {
  it('lowercases, strips diacritics and punctuation', () => {
    expect(normalizeKey('  Caf\u00e9   Au\u0301  Lait!! ')).toBe('cafe au lait');
    expect(normalizeKey('Don\u2019t Stop (Me Now)')).toBe('don t stop me now');
    expect(normalizeKey('A-B_C')).toBe('a b c');
  });

  it('builds a stable artist|title cache key', () => {
    expect(makeTrackKey('Artist - Topic', 'Song (Official Video)')).toBe('artist|song');
    expect(makeTrackKey('The Caf\u00e9', 'D\u00e9j\u00e0 Vu')).toBe('the cafe|deja vu');
    expect(makeTrackKey('Artist feat. Guest', 'Song [Remix]')).toBe('artist|song remix');
  });
});

describe('buildTrackFields', () => {
  it('trusts explicit measurement metadata', () => {
    const fields = buildTrackFields({
      title: 'Song (Official Video)',
      artist: 'Artist - Topic',
      album: 'Album',
      pageTitle: 'Unrelated page',
    });
    expect(fields).toEqual({
      title: 'Song (Official Video)',
      artist: 'Artist - Topic',
      album: 'Album',
      cleanTitle: 'Song',
      cleanArtist: 'Artist',
      trackKey: 'artist|song',
    });
  });

  it('derives artist and title from the page title when metadata is missing', () => {
    const fields = buildTrackFields({
      pageTitle: 'Artist - Title - YouTube',
      url: 'https://www.youtube.com/watch?v=abc',
    });
    expect(fields.title).toBe('Title');
    expect(fields.artist).toBe('Artist');
    expect(fields.trackKey).toBe('artist|title');
  });

  it('uses the page title as a last-resort title', () => {
    const fields = buildTrackFields({ pageTitle: 'Some Song', url: 'https://example.com/song' });
    expect(fields.title).toBe('Some Song');
    expect(fields.artist).toBe('');
    expect(fields.trackKey).toBe('|some song');
  });

  it('recovers a missing artist when the page title sides match the known title', () => {
    const fields = buildTrackFields({
      title: 'Title',
      pageTitle: 'Artist - Title',
      url: 'https://example.com',
    });
    expect(fields.artist).toBe('Artist');
    expect(fields.trackKey).toBe('artist|title');
  });

  it('ignores an ambiguous or non-matching page title for artist recovery', () => {
    const fields = buildTrackFields({ title: 'Title', pageTitle: 'Something Else - Different' });
    expect(fields.artist).toBe('');
    expect(fields.trackKey).toBe('|title');
  });

  it('returns a clean fallback for empty hints', () => {
    expect(buildTrackFields({})).toEqual({
      title: '',
      artist: '',
      album: '',
      cleanTitle: '',
      cleanArtist: '',
      trackKey: '|',
    });
  });
});

describe('detectPlatform', () => {
  it('detects supported hosts and subdomains', () => {
    expect(detectPlatform('https://music.youtube.com/watch?v=1')).toBe('ytmusic');
    expect(detectPlatform('https://www.youtube.com/watch?v=1')).toBe('youtube');
    expect(detectPlatform('https://youtube.com/watch?v=1')).toBe('youtube');
    expect(detectPlatform('https://m.youtube.com/watch?v=1')).toBe('youtube');
    expect(detectPlatform('https://open.spotify.com/track/1')).toBe('spotify');
    expect(detectPlatform('https://play.spotify.com/track/1')).toBe('spotify');
    expect(detectPlatform('https://soundcloud.com/artist/track')).toBe('soundcloud');
    expect(detectPlatform('https://m.soundcloud.com/artist/track')).toBe('soundcloud');
  });

  it('falls back to generic for other hosts and invalid URLs', () => {
    expect(detectPlatform('https://example.com/audio')).toBe('generic');
    expect(detectPlatform('https://notspotify.com/track')).toBe('generic');
    expect(detectPlatform('chrome://extensions')).toBe('generic');
    expect(detectPlatform('not a url')).toBe('generic');
  });

  it('maps platforms to track-change debounce values', () => {
    expect(platformDebounceMs('spotify')).toBe(150);
    expect(platformDebounceMs('ytmusic')).toBe(250);
    expect(platformDebounceMs('youtube')).toBe(200);
    expect(platformDebounceMs('soundcloud')).toBe(100);
    expect(platformDebounceMs('generic')).toBe(100);
  });
});
