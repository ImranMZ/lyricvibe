import type { Platform } from '../../core/platform';
import { detectPlatform } from '../../core/platform';
import type { TrackChangeReason } from '../../core/messaging';
import { buildTrackFields, splitArtistTitle } from '../../core/track/normalize';
import { emptyHints, type HintSource, type TrackHints } from '../../core/track/hints';
import { readYoutubeMusic } from './youtubeMusic';
import { readYoutube } from './youtube';
import { readSpotify } from './spotify';
import { readSoundcloud } from './soundcloud';
import { readGeneric } from './generic';
import { cleanLine, type DomHintResult } from './types';
import { parseArtistTitle, stripSiteSuffix } from './parseTitle';

export interface BridgeMetadata {
  title: string;
  artist: string;
  album: string;
  artwork: string;
}

function readPlatformDom(platform: Platform, doc: Document): DomHintResult {
  try {
    switch (platform) {
      case 'ytmusic':
        return readYoutubeMusic(doc);
      case 'youtube':
        return readYoutube(doc);
      case 'spotify':
        return readSpotify(doc);
      case 'soundcloud':
        return readSoundcloud(doc);
      default:
        return readGeneric(doc);
    }
  } catch {
    return {};
  }
}

function readMedia(doc: Document): { durationMs: number; currentTimeMs: number } {
  try {
    const nodes = Array.from(doc.querySelectorAll('video, audio')) as HTMLMediaElement[];
    let best: HTMLMediaElement | null = null;
    let bestScore = -1;
    for (const el of nodes) {
      if (!el.isConnected) continue;
      const d = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
      const playing = !el.paused && !el.ended;
      const score = d + (playing ? 1e6 : 0) + (el.tagName === 'VIDEO' ? 1 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }
    if (!best) return { durationMs: 0, currentTimeMs: 0 };
    const dur = Number.isFinite(best.duration) && best.duration > 0 ? best.duration : 0;
    const cur = Number.isFinite(best.currentTime) && best.currentTime > 0 ? best.currentTime : 0;
    return { durationMs: Math.round(dur * 1000), currentTimeMs: Math.round(cur * 1000) };
  } catch {
    return { durationMs: 0, currentTimeMs: 0 };
  }
}

/** Pure-ish hint assembly from a document, URL and optional bridge metadata (exported for tests). */
export function buildHintsFromPage(
  platform: Platform,
  doc: Document,
  url: string,
  bridge: BridgeMetadata | null,
): TrackHints {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    host = '';
  }
  const pageTitle = cleanLine(doc.title ?? '');
  const dom = readPlatformDom(platform, doc);

  let title = '';
  let artist = '';
  let album = '';
  let artworkUrl = '';
  let source: HintSource = 'generic';

  const bridgeTitle = cleanLine(bridge?.title ?? '');
  const bridgeArtist = cleanLine(bridge?.artist ?? '');
  const domTitle = cleanLine(dom.title ?? '');
  const domArtist = cleanLine(dom.artist ?? '');

  if (bridgeTitle || bridgeArtist) {
    title = bridgeTitle || bridgeArtist;
    artist = bridgeTitle ? bridgeArtist : '';
    album = cleanLine(bridge?.album ?? '');
    artworkUrl = (bridge?.artwork ?? '').trim();
    source = 'mediasession';
    if (!artist) {
      const split = splitArtistTitle(title);
      if (split) {
        artist = split.artist;
        title = split.title;
      } else if (domArtist && cleanLine(domArtist).toLowerCase() !== title.toLowerCase()) {
        artist = domArtist;
      }
    }
    if (!album && dom.album) album = cleanLine(dom.album);
    if (!artworkUrl && dom.artworkUrl) artworkUrl = dom.artworkUrl ?? '';
    if (!title && domTitle) {
      title = domTitle;
      artist = domArtist || artist;
      album = album || cleanLine(dom.album ?? '');
      source = 'dom';
    }
  } else if (domTitle) {
    title = domTitle;
    artist = domArtist;
    album = cleanLine(dom.album ?? '');
    artworkUrl = (dom.artworkUrl ?? '').trim();
    source = 'dom';
    if (!artist) {
      const split = parseArtistTitle(title);
      if (split) {
        artist = split.artist;
        title = split.title;
      }
    }
  }

  // Platform-agnostic last resort: parse the page title unambiguously.
  if (!title && pageTitle) {
    const stripped = stripSiteSuffix(pageTitle);
    const split = parseArtistTitle(stripped);
    if (split) {
      artist = artist || split.artist;
      title = split.title;
      source = 'dom';
    } else if (platform !== 'generic') {
      title = stripped;
      source = 'dom';
    }
  }

  title = cleanLine(title);
  artist = cleanLine(artist);
  album = cleanLine(album);

  const fields = buildTrackFields({ title, artist, album, pageTitle, url });
  const media = readMedia(doc);
  const hints: TrackHints = {
    ...emptyHints(),
    url,
    host,
    pageTitle,
    title,
    artist,
    album,
    durationMs: media.durationMs,
    currentTimeMs: media.currentTimeMs,
    artworkUrl,
    source,
    trackKey: title ? fields.trackKey : '',
  };
  return hints;
}

export interface DetectorOptions {
  platform?: Platform;
  doc?: Document;
  url?: string;
  pollMs?: number;
  debounceMs?: number;
  getBridgeMetadata?: () => BridgeMetadata | null;
  onChange: (hints: TrackHints, reason: TrackChangeReason) => void;
}

/**
 * Track change detector. Polls the current hints every 500 ms, reacts immediately to bridge
 * metadata updates, and commits changes only after the per-platform debounce when the candidate
 * hints are still stable and differ from the current track.
 */
export class TrackDetector {
  private readonly platform: Platform;
  private readonly doc: Document;
  private readonly initialUrl: string;
  private readonly pollMs: number;
  private readonly debounceMs: number;
  private readonly getBridgeMetadata: () => BridgeMetadata | null;
  private readonly onChange: (hints: TrackHints, reason: TrackChangeReason) => void;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private titleObserver: MutationObserver | null = null;
  private candidateKey = '';
  private pendingKey = '';
  private currentKey = '';
  private currentUrl = '';
  private destroyed = false;

  constructor(opts: DetectorOptions) {
    this.doc = opts.doc ?? document;
    this.initialUrl = opts.url ?? (typeof location !== 'undefined' ? location.href : '');
    this.platform = opts.platform ?? detectPlatform(this.initialUrl);
    this.pollMs = opts.pollMs ?? 500;
    this.debounceMs = opts.debounceMs ?? 150;
    this.getBridgeMetadata = opts.getBridgeMetadata ?? (() => null);
    this.onChange = opts.onChange;
  }

  start(): void {
    if (this.pollTimer !== null || this.destroyed) return;
    this.check();
    this.pollTimer = setInterval(() => this.check(), this.pollMs);
    this.observeTitle();
  }

  stop(): void {
    this.destroyed = true;
    if (this.pollTimer !== null) clearInterval(this.pollTimer);
    this.pollTimer = null;
    if (this.debounceTimer !== null) clearTimeout(this.debounceTimer);
    this.debounceTimer = null;
    try {
      this.titleObserver?.disconnect();
    } catch {
      // ignore
    }
    this.titleObserver = null;
  }

  /** Called when bridge metadata changes so track switches are noticed without waiting for poll. */
  notifyBridgeMetadata(): void {
    this.check();
  }

  private observeTitle(): void {
    if (typeof MutationObserver === 'undefined') return;
    try {
      const target = this.doc.head ?? this.doc.documentElement;
      if (!target) return;
      this.titleObserver = new MutationObserver(() => this.check());
      this.titleObserver.observe(target, { subtree: true, childList: true, characterData: true });
    } catch {
      // polling still works
    }
  }

  private currentUrlString(): string {
    try {
      const win = this.doc.defaultView as Window | null;
      const href = win?.location?.href;
      if (href) return href;
    } catch {
      // ignore
    }
    try {
      const href = (this.doc as Document).location?.href;
      if (href) return href;
    } catch {
      // ignore
    }
    return this.initialUrl;
  }

  readHints(): TrackHints {
    const url = this.currentUrlString();
    return buildHintsFromPage(this.platform, this.doc, url, this.getBridgeMetadata());
  }

  private static keyFor(hints: TrackHints): string {
    if (!hints.title || !hints.trackKey) return '';
    return `${hints.trackKey}|${hints.url}`;
  }

  private clearDebounce(): void {
    if (this.debounceTimer !== null) clearTimeout(this.debounceTimer);
    this.debounceTimer = null;
  }

  private schedule(key: string): void {
    this.pendingKey = key;
    this.clearDebounce();
    this.debounceTimer = setTimeout(() => this.commit(), this.debounceMs);
  }

  private check(): void {
    if (this.destroyed) return;
    const hints = this.readHints();
    const key = TrackDetector.keyFor(hints);
    if (!key) {
      this.candidateKey = '';
      this.pendingKey = '';
      this.clearDebounce();
      return;
    }
    if (key === this.candidateKey) return;
    this.candidateKey = key;
    if (key === this.currentKey) return;
    this.schedule(key);
  }

  private commit(): void {
    this.debounceTimer = null;
    if (this.destroyed) return;
    const fresh = this.readHints();
    const key = TrackDetector.keyFor(fresh);
    if (!key) {
      this.candidateKey = '';
      return;
    }
    if (key !== this.pendingKey) {
      this.candidateKey = key;
      if (key !== this.currentKey) this.schedule(key);
      return;
    }
    if (key === this.currentKey) return;
    const prevUrl = this.currentUrl;
    this.currentKey = key;
    this.candidateKey = key;
    this.currentUrl = fresh.url;
    let reason: TrackChangeReason;
    if (fresh.source === 'mediasession') reason = 'metadata';
    else if (prevUrl && prevUrl !== fresh.url) reason = 'url';
    else reason = 'dom';
    this.onChange(fresh, reason);
  }
}

export function createDetector(opts: DetectorOptions): TrackDetector {
  return new TrackDetector(opts);
}
