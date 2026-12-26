import { ClockEmitter, type ClockEvent, type ClockListener, type MediaClock } from './clock';

/** Minimal surface needed from a media element (keeps the clock unit-testable). */
export interface MediaElementLike {
  currentTime: number;
  duration: number;
  paused: boolean;
  ended?: boolean;
  playbackRate: number;
  readyState?: number;
  videoWidth?: number;
  videoHeight?: number;
  addEventListener(type: string, fn: EventListener): void;
  removeEventListener(type: string, fn: EventListener): void;
  requestVideoFrameCallback?(cb: (now: number, meta: { mediaTime: number }) => void): number;
  cancelVideoFrameCallback?(id: number): void;
  isConnected?: boolean;
}

export interface ElementClockOptions {
  now?: () => number;
  /** Sanity re-anchor interval (ms). */
  sanityIntervalMs?: number;
  /** Snap threshold (ms) for drift between prediction and media.currentTime. */
  snapThresholdMs?: number;
  /** Disable the interval (e.g. in tests that drive time manually). */
  noInterval?: boolean;
}

function finiteOr(v: number, fallback: number): number {
  return Number.isFinite(v) ? v : fallback;
}

/**
 * Clock backed by a real `<video>` / `<audio>` element.
 * - Anchors to the presented frame via `requestVideoFrameCallback` when available.
 * - Interpolates between anchors using `performance.now()` and `playbackRate`.
 * - Re-anchors on media events and every ~250 ms as a sanity check (slew-free snap only on >250 ms
 *   drift, so normal ticking never jitters).
 * - Emits `seek`, `pause`, `play`, `rate`, `discontinuity`.
 */
export class ElementClock implements MediaClock {
  readonly kind = 'element' as const;
  readonly el: MediaElementLike;
  private readonly now: () => number;
  private readonly emitter = new ClockEmitter();
  private readonly snapThresholdMs: number;
  private anchorMediaMs: number;
  private anchorPerfMs: number;
  private playing: boolean;
  private rvfcId: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;
  private lastEventTime = 0;

  private readonly onPlay = () => this.handlePlay();
  private readonly onPause = () => this.handlePause();
  private readonly onSeeking = () => this.handleSeek();
  private readonly onSeeked = () => this.handleSeek();
  private readonly onRate = () => this.handleRate();
  private readonly onWaiting = () => this.reanchor(false);
  private readonly onPlaying = () => this.handlePlay();
  private readonly onEnded = () => this.handlePause();
  private readonly onMeta = () => this.emit({ type: 'discontinuity' });

  constructor(el: MediaElementLike, opts: ElementClockOptions = {}) {
    this.el = el;
    this.now = opts.now ?? (() => performance.now());
    this.snapThresholdMs = opts.snapThresholdMs ?? 250;
    this.playing = !el.paused && !el.ended;
    this.anchorMediaMs = finiteOr(el.currentTime * 1000, 0);
    this.anchorPerfMs = this.now();

    const types: Array<[string, EventListener]> = [
      ['play', this.onPlay],
      ['playing', this.onPlaying],
      ['pause', this.onPause],
      ['seeking', this.onSeeking],
      ['seeked', this.onSeeked],
      ['ratechange', this.onRate],
      ['waiting', this.onWaiting],
      ['ended', this.onEnded],
      ['loadedmetadata', this.onMeta],
      ['durationchange', this.onMeta],
      ['emptied', this.onMeta],
    ];
    for (const [type, fn] of types) el.addEventListener(type, fn);
    this.types = types;

    this.scheduleFrame();
    if (!opts.noInterval) {
      const interval = opts.sanityIntervalMs ?? 250;
      this.timer = setInterval(() => this.sanityCheck(), interval);
    }
  }

  private types: Array<[string, EventListener]>;

  private emit(ev: ClockEvent): void {
    if (this.disposed) return;
    this.lastEventTime = this.now();
    this.emitter.emit(ev);
  }

  private reanchor(emitSeek: boolean): void {
    const actual = finiteOr(this.el.currentTime * 1000, 0);
    const wasPlaying = this.playing;
    this.anchorMediaMs = actual;
    this.anchorPerfMs = this.now();
    if (emitSeek) this.emit({ type: 'seek', positionMs: actual });
    if (wasPlaying) this.scheduleFrame();
  }

  private handlePlay(): void {
    const wasPlaying = this.playing;
    this.playing = true;
    this.reanchor(false);
    if (!wasPlaying) this.emit({ type: 'play' });
    this.scheduleFrame();
  }

  private handlePause(): void {
    const wasPlaying = this.playing;
    this.playing = false;
    this.cancelFrame();
    // Rewind to the last presented position if the element reports a slightly later time.
    const actual = finiteOr(this.el.currentTime * 1000, this.anchorMediaMs);
    this.anchorMediaMs = wasPlaying ? actual : this.anchorMediaMs;
    this.anchorPerfMs = this.now();
    if (wasPlaying) this.emit({ type: 'pause' });
  }

  private handleSeek(): void {
    this.cancelFrame();
    this.playing = !this.el.paused && !this.el.ended;
    this.reanchor(true);
    if (this.playing) this.scheduleFrame();
  }

  private handleRate(): void {
    this.reanchor(false);
    this.emit({ type: 'rate', rate: this.rate() });
  }

  private scheduleFrame(): void {
    if (this.disposed || this.rvfcId !== null) return;
    const el = this.el;
    if (typeof el.requestVideoFrameCallback !== 'function' || !this.playing) return;
    try {
      this.rvfcId = el.requestVideoFrameCallback((now: number, meta: { mediaTime: number }) => {
        this.rvfcId = null;
        if (this.disposed) return;
        if (this.el.paused || this.el.ended) {
          this.playing = false;
          return;
        }
        const mediaMs = finiteOr(meta.mediaTime * 1000, 0);
        const predicted = this.positionMs();
        const drift = mediaMs - predicted;
        if (this.playing && Math.abs(drift) > this.snapThresholdMs) {
          // Large jump without an event: treat as a seek.
          this.anchorMediaMs = mediaMs;
          this.anchorPerfMs = this.now();
          this.emit({ type: 'seek', positionMs: mediaMs });
        } else {
          this.anchorMediaMs = mediaMs;
          this.anchorPerfMs = Number.isFinite(now) ? now : this.now();
        }
        this.scheduleFrame();
      });
    } catch {
      this.rvfcId = null;
    }
  }

  private cancelFrame(): void {
    if (this.rvfcId !== null && typeof this.el.cancelVideoFrameCallback === 'function') {
      try {
        this.el.cancelVideoFrameCallback(this.rvfcId);
      } catch {
        // ignore
      }
    }
    this.rvfcId = null;
  }

  private sanityCheck(): void {
    if (this.disposed) return;
    if (this.el.paused || this.el.ended) return;
    if (!this.playing) {
      this.handlePlay();
      return;
    }
    const actual = finiteOr(this.el.currentTime * 1000, 0);
    const predicted = this.positionMs();
    const drift = actual - predicted;
    if (Math.abs(drift) > this.snapThresholdMs) {
      // Only snap on a sustained mismatch; a single noisy read between anchors is ignored.
      const driftAbs = Math.abs(drift);
      const nowMs = this.now();
      if (nowMs - this.lastEventTime > this.snapThresholdMs && driftAbs > this.snapThresholdMs) {
        this.anchorMediaMs = actual;
        this.anchorPerfMs = nowMs;
        this.emit({ type: 'seek', positionMs: actual });
      }
      return;
    }
    // Audio elements have no rVFC: anchor smoothly every sanity tick.
    if (typeof this.el.requestVideoFrameCallback !== 'function' || this.rvfcId === null) {
      this.anchorMediaMs = actual;
      this.anchorPerfMs = this.now();
    }
  }

  /** True while the element is usable as a clock (attached, has metadata, has a real duration). */
  valid(): boolean {
    if (this.disposed) return false;
    if (this.el.isConnected === false) return false;
    const rs = this.el.readyState ?? 2;
    if (rs < 1) return false;
    const d = this.el.duration;
    if (Number.isFinite(d) && d <= 1) return false;
    if (this.el.videoWidth !== undefined && this.el.videoWidth === 0 && this.el.readyState !== undefined && this.el.readyState < 2) {
      return false;
    }
    return true;
  }

  positionMs(): number {
    const dur = this.durationMs();
    let pos = this.anchorMediaMs;
    if (this.playing && !this.el.ended) {
      pos += (this.now() - this.anchorPerfMs) * this.rate();
    }
    if (pos < 0) pos = 0;
    if (dur > 0 && pos > dur) pos = dur;
    return pos;
  }

  isPlaying(): boolean {
    return this.playing && !this.el.ended;
  }

  rate(): number {
    const r = this.el.playbackRate;
    return Number.isFinite(r) && r > 0 ? r : 1;
  }

  durationMs(): number {
    const d = this.el.duration;
    return Number.isFinite(d) && d > 0 ? d * 1000 : 0;
  }

  subscribe(cb: ClockListener): () => void {
    return this.emitter.subscribe(cb);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelFrame();
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    for (const [type, fn] of this.types) this.el.removeEventListener(type, fn);
    this.emitter.clear();
  }
}

/**
 * Pick the primary media element on the page: prefer a playing element, then videos with real
 * frames, then the largest candidate. Ignores short/decorative media.
 */
export function findPrimaryMedia(doc: Document = document): HTMLMediaElement | null {
  const all = Array.from(doc.querySelectorAll('video, audio')) as HTMLMediaElement[];
  const scored: Array<{ el: HTMLMediaElement; score: number }> = [];
  for (const el of all) {
    if (!el.isConnected) continue;
    const dur = el.duration;
    if (el.readyState < 1) continue;
    if (Number.isFinite(dur) && dur <= 1) continue;
    if (el instanceof HTMLVideoElement) {
      const hasFrame = el.videoWidth > 0 && el.readyState >= 2;
      if (!hasFrame && el.paused) continue;
    }
    let score = 0;
    if (!el.paused && !el.ended) score += 1000;
    if (el instanceof HTMLVideoElement) {
      score += 100 + Math.min(200, ((el.videoWidth || 0) * (el.videoHeight || 0)) / 5000);
      if (el.videoWidth === 0) score -= 300;
    } else {
      score += 60;
    }
    if (Number.isFinite(dur) && dur > 20) score += 20;
    scored.push({ el, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.length > 0 ? scored[0].el : null;
}
