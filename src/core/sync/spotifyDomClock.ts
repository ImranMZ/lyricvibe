import type { ClockListener, MediaClock } from './clock';
import { PositionStateClock } from './positionClock';

export interface SpotifyDomClockOptions {
  now?: () => number;
  doc?: Document;
  pollMs?: number;
}

/** Parse "m:ss" / "h:mm:ss" text into milliseconds. */
export function parseTimeText(text: string): number | null {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const h = m[1] ? parseInt(m[1], 10) : 0;
  const min = parseInt(m[2], 10);
  const sec = parseInt(m[3], 10);
  return ((h * 60 + min) * 60 + sec) * 1000;
}

/**
 * Emergency fallback for Spotify Web when MediaSession samples are unavailable: polls the player's
 * position/duration text and play/pause button, feeding approximated samples into a PositionStateClock.
 */
export class SpotifyDomClock implements MediaClock {
  readonly kind = 'spotify-dom' as const;
  private readonly inner: PositionStateClock;
  private readonly doc: Document;
  private readonly pollMs: number;
  private readonly timer: ReturnType<typeof setInterval>;
  private lastPollAt = -Infinity;
  private hasTimeFlag = false;

  constructor(opts: SpotifyDomClockOptions = {}) {
    const now = opts.now ?? (() => performance.now());
    this.doc = opts.doc ?? document;
    this.pollMs = opts.pollMs ?? 250;
    this.inner = new PositionStateClock({ now, snapThresholdMs: 1200, slewFactor: 0.3 });
    this.poll();
    this.timer = setInterval(() => this.poll(), this.pollMs);
  }

  private poll(): void {
    try {
      const posEl = this.doc.querySelector('[data-testid="playback-position"]');
      const durEl = this.doc.querySelector('[data-testid="playback-duration"]');
      const btn = this.doc.querySelector('[data-testid="control-button-playpause"]');
      if (!posEl) return;
      const posMs = parseTimeText(posEl.textContent ?? '');
      if (posMs === null) return;
      const durMs = durEl ? parseTimeText(durEl.textContent ?? '') ?? 0 : 0;
      let playing = this.inner.isPlaying();
      const label = (btn?.getAttribute('aria-label') ?? btn?.getAttribute('data-testid') ?? '').toLowerCase();
      if (label.includes('pause')) playing = true;
      else if (label.includes('play')) playing = false;
      this.inner.push({
        positionMs: posMs,
        durationMs: durMs,
        playbackRate: 1,
        playbackState: playing ? 'playing' : 'paused',
        wallMs: Date.now(),
      });
      this.hasTimeFlag = true;
      this.lastPollAt = this.inner.positionMs() >= 0 ? performance.now() : -Infinity;
    } catch {
      // DOM changed: keep last anchor
    }
  }

  hasTime(): boolean {
    return this.hasTimeFlag;
  }

  fresh(): boolean {
    return this.hasTimeFlag;
  }

  positionMs(): number {
    return this.inner.positionMs();
  }

  isPlaying(): boolean {
    return this.inner.isPlaying();
  }

  rate(): number {
    return 1;
  }

  durationMs(): number {
    return this.inner.durationMs();
  }

  subscribe(cb: ClockListener): () => void {
    return this.inner.subscribe(cb);
  }

  dispose(): void {
    clearInterval(this.timer);
    this.inner.dispose();
  }
}
