export type HintSource = 'mediasession' | 'dom' | 'generic';

export interface TrackHints {
  url: string;
  host: string;
  pageTitle: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  currentTimeMs: number;
  artworkUrl: string;
  source: HintSource;
  trackKey: string;
}

export function emptyHints(): TrackHints {
  return {
    url: '',
    host: '',
    pageTitle: '',
    title: '',
    artist: '',
    album: '',
    durationMs: 0,
    currentTimeMs: 0,
    artworkUrl: '',
    source: 'generic',
    trackKey: '',
  };
}

function str(v: unknown, max = 300): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;
}

/** Validate/normalize a hints object arriving over runtime messaging. */
export function sanitizeHints(input: unknown): TrackHints {
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const source = src.source === 'mediasession' || src.source === 'dom' ? src.source : 'generic';
  return {
    url: str(src.url, 2048),
    host: str(src.host, 200),
    pageTitle: str(src.pageTitle),
    title: str(src.title),
    artist: str(src.artist),
    album: str(src.album),
    durationMs: num(src.durationMs),
    currentTimeMs: num(src.currentTimeMs),
    artworkUrl: str(src.artworkUrl, 1024),
    source,
    trackKey: str(src.trackKey, 500),
  };
}
