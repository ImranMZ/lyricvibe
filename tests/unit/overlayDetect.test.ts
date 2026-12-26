import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildHintsFromPage,
  TrackDetector,
  type BridgeMetadata,
} from '../../src/overlay/detect';
import {
  parseArtistTitle,
  parseSpotifyPageTitle,
  stripSiteSuffix,
} from '../../src/overlay/detect/parseTitle';
import type { TrackChangeReason } from '../../src/core/messaging';
import type { TrackHints } from '../../src/core/track/hints';

interface FakeEl {
  textContent?: string | null;
  src?: string;
  getAttribute?(name: string): string | null;
  querySelectorAll?(selector: string): FakeEl[];
}

interface FakeDocOptions {
  title?: string;
  href?: string;
  q?: Record<string, FakeEl | null>;
  qsa?: Record<string, FakeEl[]>;
}

function fakeDoc(opts: FakeDocOptions = {}): Document {
  const { title = '', href = 'https://example.com/song', q = {}, qsa = {} } = opts;
  return {
    get title() {
      return title;
    },
    defaultView: { location: { href } },
    querySelector(selector: string) {
      return q[selector] ?? null;
    },
    querySelectorAll(selector: string) {
      return qsa[selector] ?? [];
    },
  } as unknown as Document;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('stripSiteSuffix', () => {
  it('removes trailing site names and collapses whitespace', () => {
    expect(stripSiteSuffix('  Song   -   YouTube  ')).toBe('Song');
    expect(stripSiteSuffix('Song - YouTube Music')).toBe('Song');
    expect(stripSiteSuffix('Song | Spotify')).toBe('Song');
    expect(stripSiteSuffix('Song • Spotify - Web Player')).toBe('Song');
    expect(stripSiteSuffix('Song — SoundCloud')).toBe('Song');
    expect(stripSiteSuffix('Song - Official Site')).toBe('Song');
    expect(stripSiteSuffix('Song - Home')).toBe('Song');
  });

  it('removes repeated site suffixes', () => {
    expect(stripSiteSuffix('Song - YouTube - YouTube Music')).toBe('Song');
    expect(stripSiteSuffix('Song | Spotify - Spotify')).toBe('Song');
  });

  it('leaves titles without an exact site suffix untouched', () => {
    expect(stripSiteSuffix('Song - YouTube Music Videos')).toBe('Song - YouTube Music Videos');
    expect(stripSiteSuffix('Song of the South')).toBe('Song of the South');
    expect(stripSiteSuffix('')).toBe('');
  });
});

describe('parseArtistTitle', () => {
  it('splits unambiguous artist/title pairs after stripping the site suffix', () => {
    expect(parseArtistTitle('Artist - Title - YouTube')).toEqual({ artist: 'Artist', title: 'Title' });
    expect(parseArtistTitle('Artist – Title | Spotify')).toEqual({ artist: 'Artist', title: 'Title' });
    expect(parseArtistTitle('The Band — My Song - SoundCloud')).toEqual({
      artist: 'The Band',
      title: 'My Song',
    });
  });

  it('returns null when no single separator exists', () => {
    expect(parseArtistTitle('Just a Song - YouTube')).toBeNull();
    expect(parseArtistTitle('A - B - C - YouTube')).toBeNull();
    expect(parseArtistTitle(' - Leading - YouTube')).toBeNull();
    expect(parseArtistTitle('')).toBeNull();
  });
});

describe('parseSpotifyPageTitle', () => {
  it('parses Spotify song, single and album document titles', () => {
    expect(parseSpotifyPageTitle('My Song - song and lyrics by The Band | Spotify')).toEqual({
      artist: 'The Band',
      title: 'My Song',
    });
    expect(parseSpotifyPageTitle('My Song - song by The Band | Spotify')).toEqual({
      artist: 'The Band',
      title: 'My Song',
    });
    expect(parseSpotifyPageTitle('My Song - single by The Band')).toEqual({
      artist: 'The Band',
      title: 'My Song',
    });
    expect(parseSpotifyPageTitle('My Song - album by The Band | Spotify')).toEqual({
      artist: 'The Band',
      title: 'My Song',
    });
  });

  it('drops deluxe markers from the parsed title and keeps multi-word artists', () => {
    expect(
      parseSpotifyPageTitle('My Song | Deluxe - song and lyrics by The Full Band | Spotify'),
    ).toEqual({ artist: 'The Full Band', title: 'My Song' });
    expect(parseSpotifyPageTitle('My Song • Remastered - single by The Full Band')).toEqual({
      artist: 'The Full Band',
      title: 'My Song',
    });
  });

  it('falls back to generic artist/title parsing and returns null otherwise', () => {
    expect(parseSpotifyPageTitle('Artist - Title - Spotify')).toEqual({
      artist: 'Artist',
      title: 'Title',
    });
    expect(parseSpotifyPageTitle('Just a Song')).toBeNull();
    expect(parseSpotifyPageTitle('')).toBeNull();
  });
});

describe('buildHintsFromPage', () => {
  it('parses a generic page title into artist and title hints', () => {
    const doc = fakeDoc({ title: 'Artist - Title', href: 'https://example.com/song' });
    expect(buildHintsFromPage('generic', doc, 'https://example.com/song', null)).toEqual({
      url: 'https://example.com/song',
      host: 'example.com',
      pageTitle: 'Artist - Title',
      title: 'Title',
      artist: 'Artist',
      album: '',
      durationMs: 0,
      currentTimeMs: 0,
      artworkUrl: '',
      source: 'dom',
      trackKey: 'artist|title',
    });
  });

  it('uses the page title as the title for generic pages without a separator', () => {
    const doc = fakeDoc({ title: 'Just a Song' });
    const hints = buildHintsFromPage('generic', doc, 'https://example.com/song', null);
    expect(hints).toMatchObject({
      title: 'Just a Song',
      artist: '',
      pageTitle: 'Just a Song',
      source: 'dom',
      trackKey: '|just a song',
    });
  });

  it('prefers bridge metadata over DOM hints', () => {
    const doc = fakeDoc({ title: '' });
    const bridge: BridgeMetadata = {
      title: 'Bridge Song',
      artist: 'Bridge Artist',
      album: 'Bridge Album',
      artwork: 'https://art.example/cover.jpg',
    };
    const hints = buildHintsFromPage('generic', doc, 'https://example.com/song', bridge);
    expect(hints).toMatchObject({
      url: 'https://example.com/song',
      host: 'example.com',
      pageTitle: '',
      title: 'Bridge Song',
      artist: 'Bridge Artist',
      album: 'Bridge Album',
      artworkUrl: 'https://art.example/cover.jpg',
      source: 'mediasession',
      trackKey: 'bridge artist|bridge song',
    });
  });

  it('splits an artist and title out of a bridge title when no bridge artist exists', () => {
    const doc = fakeDoc({ title: '' });
    const hints = buildHintsFromPage('generic', doc, 'https://example.com/song', {
      title: 'Bridge Artist - Bridge Song',
      artist: '',
      album: '',
      artwork: '',
    });
    expect(hints).toMatchObject({
      title: 'Bridge Song',
      artist: 'Bridge Artist',
      source: 'mediasession',
      artworkUrl: '',
      trackKey: 'bridge artist|bridge song',
    });
  });

  it('fills missing bridge album and artwork from platform DOM hints and artist from DOM', () => {
    const byline: FakeEl = {
      textContent: 'ignored',
      querySelectorAll(selector: string) {
        return selector === 'a' ? [{ textContent: ' YT Artist ' }, { textContent: ' YT Album ' }] : [];
      },
    };
    const doc = fakeDoc({
      title: 'Page Title',
      q: {
        '.title.ytmusic-player-bar': { textContent: 'YT Title' },
        '.byline.ytmusic-player-bar': byline,
        '.image.ytmusic-player-bar': { src: 'https://img.example/yt.jpg' },
      },
    });
    const hints = buildHintsFromPage('ytmusic', doc, 'https://music.youtube.com/watch?v=1', {
      title: 'Bridge Song',
      artist: '',
      album: '',
      artwork: '',
    });
    expect(hints).toMatchObject({
      host: 'music.youtube.com',
      pageTitle: 'Page Title',
      title: 'Bridge Song',
      artist: 'YT Artist',
      album: 'YT Album',
      artworkUrl: 'https://img.example/yt.jpg',
      source: 'mediasession',
      trackKey: 'yt artist|bridge song',
    });
  });

  it('reads YouTube Music title, artist, album and artwork from the player bar', () => {
    const byline: FakeEl = {
      textContent: 'ignored',
      querySelectorAll(selector: string) {
        return selector === 'a' ? [{ textContent: ' YT Artist ' }, { textContent: ' YT Album ' }] : [];
      },
    };
    const doc = fakeDoc({
      title: 'Page Title',
      q: {
        '.title.ytmusic-player-bar': { textContent: 'YT Title' },
        '.byline.ytmusic-player-bar': byline,
        '.image.ytmusic-player-bar': { src: 'https://img.example/yt.jpg' },
      },
    });
    const hints = buildHintsFromPage('ytmusic', doc, 'https://music.youtube.com/watch?v=1', null);
    expect(hints).toMatchObject({
      title: 'YT Title',
      artist: 'YT Artist',
      album: 'YT Album',
      artworkUrl: 'https://img.example/yt.jpg',
      source: 'dom',
      trackKey: 'yt artist|yt title',
    });
  });

  it('prefers a connected playing media element, then rounds duration and current time', () => {
    const playingAudio = {
      isConnected: true,
      duration: 50.123,
      paused: false,
      ended: false,
      currentTime: 5.4321,
      tagName: 'AUDIO',
    };
    const pausedVideo = {
      isConnected: true,
      duration: 300,
      paused: true,
      ended: false,
      currentTime: 20,
      tagName: 'VIDEO',
    };
    const disconnected = {
      isConnected: false,
      duration: 999,
      paused: false,
      ended: false,
      currentTime: 77,
      tagName: 'VIDEO',
    };
    const ended = {
      isConnected: true,
      duration: 1000,
      paused: false,
      ended: true,
      currentTime: 1000,
      tagName: 'VIDEO',
    };
    const doc = fakeDoc({
      title: 'Artist - Title',
      qsa: { 'video, audio': [disconnected, pausedVideo, ended, playingAudio] as unknown as FakeEl[] },
    });
    const hints = buildHintsFromPage('generic', doc, 'https://example.com/song', null);
    expect(hints).toMatchObject({
      durationMs: 50_123,
      currentTimeMs: 5432,
      title: 'Title',
      artist: 'Artist',
    });
  });

  it('falls back to the returned DOM hints when bridge metadata is absent', () => {
    const doc = fakeDoc({ title: 'Just a Song' });
    const hints = buildHintsFromPage('generic', doc, 'not a url', {
      title: '',
      artist: '',
      album: '',
      artwork: '',
    });
    expect(hints.host).toBe('');
    expect(hints.source).toBe('dom');
    expect(hints.title).toBe('Just a Song');
  });
});

interface DetectorSetup {
  title?: string;
  href?: string;
  pollMs?: number;
  debounceMs?: number;
  onChange: (hints: TrackHints, reason: TrackChangeReason) => void;
}

function setupDetector(opts: DetectorSetup) {
  let title = opts.title ?? 'Artist - Title';
  let href = opts.href ?? 'https://example.com/track1';
  let bridge: BridgeMetadata | null = null;
  const doc = {
    get title() {
      return title;
    },
    defaultView: {
      location: {
        get href() {
          return href;
        },
      },
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
  } as unknown as Document;
  const detector = new TrackDetector({
    platform: 'generic',
    doc,
    url: href,
    pollMs: opts.pollMs ?? 500,
    debounceMs: opts.debounceMs ?? 150,
    getBridgeMetadata: () => bridge,
    onChange: opts.onChange,
  });
  return {
    detector,
    setTitle(value: string) {
      title = value;
    },
    setHref(value: string) {
      href = value;
    },
    setBridge(value: BridgeMetadata | null) {
      bridge = value;
    },
  };
}

describe('TrackDetector', () => {
  it('commits the initial track only after the debounce window', () => {
    vi.useFakeTimers();
    const onChange = vi.fn<(hints: TrackHints, reason: TrackChangeReason) => void>();
    const { detector } = setupDetector({ onChange });
    detector.start();

    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(149);
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onChange).toHaveBeenCalledTimes(1);
    const [hints, reason] = onChange.mock.calls[0];
    expect(hints).toMatchObject({
      title: 'Title',
      artist: 'Artist',
      url: 'https://example.com/track1',
      host: 'example.com',
      pageTitle: 'Artist - Title',
      source: 'dom',
      trackKey: 'artist|title',
    });
    expect(reason).toBe('dom');
    expect(detector.readHints()).toEqual(hints);

    vi.advanceTimersByTime(2000);
    expect(onChange).toHaveBeenCalledTimes(1);
    detector.stop();
  });

  it('coalesces rapid DOM title changes and emits only the settled track', () => {
    vi.useFakeTimers();
    const onChange = vi.fn<(hints: TrackHints, reason: TrackChangeReason) => void>();
    const { detector, setTitle } = setupDetector({ onChange });
    detector.start();
    vi.advanceTimersByTime(150);
    expect(onChange).toHaveBeenCalledTimes(1);
    onChange.mockClear();

    setTitle('Artist - Second');
    vi.advanceTimersByTime(350); // poll at 500 ms, schedule commit at 650 ms
    expect(onChange).not.toHaveBeenCalled();

    setTitle('Artist - Third');
    vi.advanceTimersByTime(100);
    setTitle('Artist - Fourth');
    vi.advanceTimersByTime(50); // commit at 650 ms sees a different title and reschedules
    expect(onChange).not.toHaveBeenCalled();

    vi.advanceTimersByTime(150); // 800 ms: settled title commits
    expect(onChange).toHaveBeenCalledTimes(1);
    const [hints, reason] = onChange.mock.calls[0];
    expect(hints.title).toBe('Fourth');
    expect(hints.artist).toBe('Artist');
    expect(reason).toBe('dom');

    vi.advanceTimersByTime(1000);
    expect(onChange).toHaveBeenCalledTimes(1);
    detector.stop();
  });

  it('reports a url reason when only the page URL changes', () => {
    vi.useFakeTimers();
    const onChange = vi.fn<(hints: TrackHints, reason: TrackChangeReason) => void>();
    const { detector, setHref } = setupDetector({ onChange });
    detector.start();
    vi.advanceTimersByTime(150);
    onChange.mockClear();

    setHref('https://example.com/track2');
    vi.advanceTimersByTime(350);
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(150);
    expect(onChange).toHaveBeenCalledTimes(1);
    const [hints, reason] = onChange.mock.calls[0];
    expect(hints.url).toBe('https://example.com/track2');
    expect(hints.title).toBe('Title');
    expect(reason).toBe('url');
    detector.stop();
  });

  it('reports a metadata reason when bridge metadata changes and notifies the detector', () => {
    vi.useFakeTimers();
    const onChange = vi.fn<(hints: TrackHints, reason: TrackChangeReason) => void>();
    const { detector, setBridge } = setupDetector({ onChange });
    detector.start();
    vi.advanceTimersByTime(150);
    onChange.mockClear();

    setBridge({
      title: 'Bridge Song',
      artist: 'Bridge Artist',
      album: 'Bridge Album',
      artwork: 'https://art.example/cover.jpg',
    });
    detector.notifyBridgeMetadata();
    expect(detector.readHints()).toMatchObject({
      title: 'Bridge Song',
      artist: 'Bridge Artist',
      source: 'mediasession',
    });
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(149);
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onChange).toHaveBeenCalledTimes(1);
    const [hints, reason] = onChange.mock.calls[0];
    expect(hints).toMatchObject({
      title: 'Bridge Song',
      artist: 'Bridge Artist',
      album: 'Bridge Album',
      artworkUrl: 'https://art.example/cover.jpg',
      source: 'mediasession',
      trackKey: 'bridge artist|bridge song',
    });
    expect(reason).toBe('metadata');
    detector.stop();
  });

  it('waits for a detectable title when the page initially has none', () => {
    vi.useFakeTimers();
    const onChange = vi.fn<(hints: TrackHints, reason: TrackChangeReason) => void>();
    const { detector, setTitle } = setupDetector({ title: '', onChange });
    detector.start();

    vi.advanceTimersByTime(1000);
    expect(onChange).not.toHaveBeenCalled();

    setTitle('Artist - Later');
    vi.advanceTimersByTime(500);
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(150);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].title).toBe('Later');
    expect(onChange.mock.calls[0][1]).toBe('dom');
    detector.stop();
  });

  it('stop cancels the pending debounce and polling, and prevents restarting', () => {
    vi.useFakeTimers();
    const onChange = vi.fn<(hints: TrackHints, reason: TrackChangeReason) => void>();
    const { detector, setTitle } = setupDetector({ onChange });
    detector.start();
    vi.advanceTimersByTime(150);
    expect(onChange).toHaveBeenCalledTimes(1);
    onChange.mockClear();

    setTitle('Artist - After');
    vi.advanceTimersByTime(350); // poll at 500 ms schedules a commit at 650 ms
    detector.stop();
    detector.stop();
    vi.advanceTimersByTime(1000);
    expect(onChange).not.toHaveBeenCalled();

    detector.start();
    vi.advanceTimersByTime(1000);
    expect(onChange).not.toHaveBeenCalled();
    expect(detector.readHints().title).toBe('After');
  });
});
