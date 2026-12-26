export type LineRole = 'punch' | 'main' | 'mixed' | 'tag';

export interface WordToken {
  text: string;
  startMs: number;
  endMs: number;
}

/** A visual layer (support / main / tag) references a contiguous slice of the line's word tokens. */
export interface LayerSpec {
  kind: 'support' | 'main' | 'tag';
  wordStart: number;
  wordEnd: number;
}

export interface LyricLine {
  index: number;
  startMs: number;
  endMs: number;
  /** Time at which the line should fade out (<= endMs). */
  clearAtMs: number;
  text: string;
  words: WordToken[];
  hasExplicitWordTiming: boolean;
  role: LineRole;
  layoutHint: string;
  layers: LayerSpec[];
  source: 'enhanced' | 'line' | 'plain';
}

export type LyricsProvider = 'LRCLIB' | 'lyrics.ovh' | 'NetEase';

/** Display name for a lyrics provider id (unknown/legacy values fall back to LRCLIB). */
export function providerLabel(provider: string): string {
  if (provider === 'lyrics.ovh') return 'lyrics.ovh';
  if (provider === 'NetEase') return 'NetEase';
  return 'LRCLIB';
}

export interface LyricsDoc {
  provider: LyricsProvider;
  synced: boolean;
  lines: LyricLine[];
  rawSynced?: string;
  rawPlain?: string;
}

export interface TrackInfo {
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  cleanTitle: string;
  cleanArtist: string;
  trackKey: string;
}

/** Raw word with a start timestamp only (as parsed from enhanced LRC). */
export interface RawWord {
  text: string;
  timeMs: number;
}

export interface ParsedLrcLine {
  startMs: number;
  text: string;
  words?: RawWord[];
}

export interface ParsedLrc {
  synced: boolean;
  offsetMs: number;
  hasWordTiming: boolean;
  lines: ParsedLrcLine[];
}

/** Payload sent from the background service worker to the overlay. */
export interface LyricsPayload {
  track: {
    title: string;
    artist: string;
    album: string;
    durationMs: number;
    trackKey: string;
    provider: LyricsProvider;
    hasWordTiming: boolean;
    synced: boolean;
  };
  rawSynced: string;
  rawPlain: string;
  fetchedAt: number;
}
