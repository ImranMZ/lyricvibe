import { ClockEmitter, type ClockListener, type MediaClock } from './clock';

export interface BridgePositionSample {
  positionMs: number;
  durationMs: number;
  playbackRate: number;
  playbackState: 'none' | 'paused' | 'playing' | string;
  wallMs?: number;
}

export interface PositionClockOptions {
  now?: () => number;
  /** Differences larger than this are treated as seeks (snap + seek event). */
  snapThresholdMs?: number;
  /** Fraction of a small delta corrected per sample. */
  slewFactor?: number;
  /** Cap for the sample-age extrapolation (ms). */
  maxSampleAgeMs?: number;
}

/**
 * Clock driven by MediaSession `setPositionState` samples (posted by the MAIN-world bridge).
 * Samples are interpolated by wall clock; small jitter is slew-corrected, large jumps snap and emit
 * a seek event, and playback state changes come from the exact `playbackState` field.
 */
export class PositionStateClock implements MediaClock {
  readonly kind = 'mediasession' as const;
  private readonly now: () => number;
  private readonly snapThresholdMs: number;
  private readonly slewFactor: number;
  private readonly maxSampleAgeMs: number;
  private readonly emitter = new ClockEmitter();

  private anchorPosMs = 0;
  private anchorPerfMs = 0;
  private rateVal = 1;
  private playingVal = false;
  private durMs = 0;
  private hasSampleFlag = false;
  private lastSampleAt = -Infinity;
  private lastSeq = -1;

  constructor(opts: PositionClockOptions = {}) {
    this.now = opts.now ?? (() => performance.now());
    this.snapThresholdMs = opts.snapThresholdMs ?? 600;
    this.slewFactor = opts.slewFactor ?? 0.25;
    this.maxSampleAgeMs = opts.maxSampleAgeMs ?? 500;
  }

  push(sample: BridgePositionSample, receiptWallMs: number = Date.now()): void {
    if (!Number.isFinite(sample.positionMs)) return;
    const now = this.now();
    const wall = sample.wallMs ?? receiptWallMs;
    const age = Math.min(this.maxSampleAgeMs, Math.max(0, receiptWallMs - wall));
    const nextRate = Number.isFinite(sample.playbackRate) && sample.playbackRate > 0 ? sample.playbackRate : 1;
    const nextPlaying = sample.playbackState === 'playing';
    const dur = Number.isFinite(sample.durationMs) && sample.durationMs > 0 ? sample.durationMs : this.durMs;

    const samplePosNow = sample.positionMs + (nextPlaying ? age * nextRate : 0);

    if (!this.hasSampleFlag) {
      this.anchorPosMs = samplePosNow;
      this.anchorPerfMs = now;
      this.rateVal = nextRate;
      this.playingVal = nextPlaying;
      this.durMs = dur;
      this.hasSampleFlag = true;
      this.lastSampleAt = now;
      this.emitter.emit(nextPlaying ? { type: 'play' } : { type: 'pause' });
      return;
    }

    const predicted = this.positionMs();
    const delta = samplePosNow - predicted;
    const stateChanged = nextPlaying !== this.playingVal;

    this.rateVal = nextRate;
    this.playingVal = nextPlaying;
    this.durMs = dur;
    this.lastSampleAt = now;

    if (stateChanged) {
      this.anchorPosMs = samplePosNow;
      this.anchorPerfMs = now;
      this.emitter.emit(nextPlaying ? { type: 'play' } : { type: 'pause' });
      return;
    }
    if (Math.abs(delta) > this.snapThresholdMs) {
      this.anchorPosMs = samplePosNow;
      this.anchorPerfMs = now;
      this.emitter.emit({ type: 'seek', positionMs: samplePosNow });
      return;
    }
    // Slew: move the prediction toward the sample by `slewFactor` of the delta.
    this.anchorPosMs = samplePosNow - delta * (1 - this.slewFactor);
    this.anchorPerfMs = now;
  }

  /** Optional sequence guard for out-of-order posts. */
  pushSeq(seq: number, sample: BridgePositionSample, receiptWallMs: number = Date.now()): void {
    if (seq <= this.lastSeq) return;
    this.lastSeq = seq;
    this.push(sample, receiptWallMs);
  }

  hasSample(): boolean {
    return this.hasSampleFlag;
  }

  fresh(maxAgeMs = 5000): boolean {
    return this.hasSampleFlag && this.now() - this.lastSampleAt <= maxAgeMs;
  }

  msSinceSample(): number {
    return this.hasSampleFlag ? this.now() - this.lastSampleAt : Infinity;
  }

  positionMs(): number {
    if (!this.hasSampleFlag) return 0;
    let pos = this.anchorPosMs;
    if (this.playingVal) {
      pos += (this.now() - this.anchorPerfMs) * this.rateVal;
      if (this.durMs > 0) pos = Math.min(pos, this.durMs);
    }
    return Math.max(0, pos);
  }

  isPlaying(): boolean {
    return this.playingVal;
  }

  rate(): number {
    return this.rateVal;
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
