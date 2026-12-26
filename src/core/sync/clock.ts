export type ClockKind = 'element' | 'mediasession' | 'fallback' | 'spotify-dom';

export type ClockEvent =
  | { type: 'seek'; positionMs: number }
  | { type: 'pause' }
  | { type: 'play' }
  | { type: 'rate'; rate: number }
  | { type: 'discontinuity' };

export type ClockListener = (ev: ClockEvent) => void;

export interface MediaClock {
  readonly kind: ClockKind;
  /** Interpolated playback position in ms. */
  positionMs(): number;
  isPlaying(): boolean;
  rate(): number;
  durationMs(): number;
  subscribe(cb: ClockListener): () => void;
  dispose(): void;
}

export class ClockEmitter {
  private listeners = new Set<ClockListener>();

  subscribe(cb: ClockListener): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  emit(ev: ClockEvent): void {
    for (const cb of Array.from(this.listeners)) {
      try {
        cb(ev);
      } catch {
        // listeners must never break the clock
      }
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
