import type { Platform } from '../platform';
import { ClockEmitter, type ClockEvent, type ClockKind, type ClockListener, type MediaClock } from './clock';
import { ElementClock, findPrimaryMedia, type MediaElementLike } from './elementClock';
import { FallbackClock } from './fallbackClock';
import { PositionStateClock, type BridgePositionSample } from './positionClock';
import { SpotifyDomClock } from './spotifyDomClock';

export interface ClockManagerOptions {
  platform: Platform;
  now?: () => number;
  findElement?: () => MediaElementLike | null;
  /** Initial position/duration used by the fallback clock. */
  startMs?: number;
  durationMs?: number;
  /** Disable the 500 ms auto-selection interval (tests). */
  noInterval?: boolean;
  /** Disable the Spotify DOM fallback (tests / non-DOM environments). */
  enableDomFallback?: boolean;
  doc?: Document;
}

/**
 * Aggregates ElementClock, PositionStateClock, SpotifyDomClock and FallbackClock, and picks the most
 * trustworthy source for the current platform:
 * - Spotify: MediaSession samples (PositionStateClock) -> SpotifyDomClock -> ElementClock -> fallback
 * - YouTube Music / YouTube / SoundCloud / generic: ElementClock -> fresh PositionStateClock -> fallback
 * On source switch the current position is carried over so the lyrics never jump.
 */
export class ClockManager implements MediaClock {
  readonly positionClock: PositionStateClock;
  elementClock: ElementClock | null = null;
  readonly domClock: SpotifyDomClock | null;
  readonly fallback: FallbackClock;
  private readonly platform: Platform;
  private readonly now: () => number;
  private readonly findElement: () => MediaElementLike | null;
  private readonly emitter = new ClockEmitter();
  private readonly unsubs: Array<() => void> = [];
  private readonly timer: ReturnType<typeof setInterval> | null = null;
  private activeClock: MediaClock;
  private disposed = false;

  constructor(opts: ClockManagerOptions) {
    this.platform = opts.platform;
    this.now = opts.now ?? (() => performance.now());
    const doc = opts.doc ?? (typeof document !== 'undefined' ? document : undefined);
    this.findElement = opts.findElement ?? (() => (doc ? findPrimaryMedia(doc) : null));
    this.positionClock = new PositionStateClock({ now: this.now });
    this.fallback = new FallbackClock({
      now: this.now,
      startMs: opts.startMs ?? 0,
      durationMs: opts.durationMs ?? 0,
    });
    const domEnabled = opts.enableDomFallback ?? !!doc;
    this.domClock =
      this.platform === 'spotify' && domEnabled && doc ? new SpotifyDomClock({ now: this.now, doc }) : null;

    this.ensureElement();
    this.activeClock = this.choose();

    for (const src of this.allSources()) {
      const unsub = src.subscribe((ev) => {
        if (this.disposed) return;
        if (src === this.activeClock) this.emitter.emit(ev);
      });
      this.unsubs.push(unsub);
    }

    if (!opts.noInterval) {
      this.timer = setInterval(() => this.reselect(), 500);
    }
  }

  private allSources(): MediaClock[] {
    const list: MediaClock[] = [this.positionClock, this.fallback];
    if (this.elementClock) list.push(this.elementClock);
    if (this.domClock) list.push(this.domClock);
    return list;
  }

  private ensureElement(): void {
    if (this.elementClock && this.elementClock.valid()) return;
    const el = this.findElement();
    if (!el) return;
    if (this.elementClock && this.elementClock.el === el) return;
    const old = this.elementClock;
    if (old) old.dispose();
    this.elementClock = new ElementClock(el, { now: this.now });
    const unsub = this.elementClock.subscribe((ev) => {
      if (!this.disposed && this.elementClock === this.activeClock) this.emitter.emit(ev);
    });
    this.unsubs.push(unsub);
  }

  private choose(): MediaClock {
    const el = this.elementClock;
    const position = this.positionClock;
    if (this.platform === 'spotify') {
      if (position.hasSample() && position.fresh(3000)) return position;
      if (this.domClock && this.domClock.hasTime()) return this.domClock;
      if (position.hasSample() && (position.isPlaying() || !el || !el.valid())) return position;
      if (el && el.valid()) return el;
      return this.fallback;
    }
    if (el && el.valid()) return el;
    if (position.fresh(4000)) return position;
    return this.fallback;
  }

  /** Re-evaluate the best clock source. Called every 500 ms and when bridge samples arrive. */
  reselect(): void {
    if (this.disposed) return;
    this.ensureElement();
    const next = this.choose();
    if (next === this.activeClock) return;
    const prev = this.activeClock;
    const prevPos = prev.positionMs();
    if (next === this.fallback) {
      this.fallback.rebase(prevPos, prev.isPlaying(), prev.durationMs() || this.fallback.durationMs());
    }
    this.activeClock = next;
    this.emitter.emit({ type: 'discontinuity' });
  }

  pushBridgeSample(sample: BridgePositionSample, receiptWallMs: number = Date.now()): void {
    this.positionClock.push(sample, receiptWallMs);
    this.reselect();
  }

  get kind(): ClockKind {
    return this.activeClock.kind;
  }

  positionMs(): number {
    return this.activeClock.positionMs();
  }

  isPlaying(): boolean {
    return this.activeClock.isPlaying();
  }

  rate(): number {
    return this.activeClock.rate();
  }

  durationMs(): number {
    const d = this.activeClock.durationMs();
    if (d > 0) return d;
    const el = this.elementClock;
    return el ? el.durationMs() : this.positionClock.durationMs();
  }

  subscribe(cb: ClockListener): () => void {
    return this.emitter.subscribe(cb);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.timer !== null) clearInterval(this.timer);
    for (const u of this.unsubs) u();
    this.elementClock?.dispose();
    this.positionClock.dispose();
    this.domClock?.dispose();
    this.fallback.dispose();
    this.emitter.clear();
  }
}

export type { ClockEvent };
