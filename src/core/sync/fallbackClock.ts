import { ClockEmitter, type ClockListener, type MediaClock } from './clock';

export interface FallbackClockOptions {
  startMs?: number;
  durationMs?: number;
  playing?: boolean;
  now?: () => number;
}

/**
 * Last-resort clock for pages with neither a usable media element nor MediaSession samples.
 * It free-runs from a start position at 1x, capped at the known duration.
 */
export class FallbackClock implements MediaClock {
  readonly kind = 'fallback' as const;
  private readonly now: () => number;
  private readonly emitter = new ClockEmitter();
  private baseMs: number;
  private basePerfMs: number;
  private durMs: number;
  private playingVal: boolean;

  constructor(opts: FallbackClockOptions = {}) {
    this.now = opts.now ?? (() => performance.now());
    this.baseMs = Math.max(0, opts.startMs ?? 0);
    this.durMs = Math.max(0, opts.durationMs ?? 0);
    this.playingVal = opts.playing ?? true;
    this.basePerfMs = this.now();
  }

  /** Re-base without emitting (used when the aggregator switches clock source). */
  rebase(positionMs: number, playing = this.playingVal, durationMs = this.durMs): void {
    this.baseMs = Math.max(0, positionMs);
    this.basePerfMs = this.now();
    this.playingVal = playing;
    this.durMs = durationMs;
  }

  positionMs(): number {
    let pos = this.baseMs;
    if (this.playingVal) pos += this.now() - this.basePerfMs;
    if (this.durMs > 0) pos = Math.min(pos, this.durMs);
    return Math.max(0, pos);
  }

  isPlaying(): boolean {
    return this.playingVal;
  }

  rate(): number {
    return 1;
  }

  durationMs(): number {
    return this.durMs;
  }

  subscribe(cb: ClockListener): () => void {
    return this.emitter.subscribe(cb);
  }

  dispose(): void {
    this.emitter.clear();
  }
}
