/**
 * MAIN-world MediaSession bridge.
 *
 * Runs in the page's JavaScript world (injected via chrome.scripting) and posts a tiny, versioned
 * snapshot of `navigator.mediaSession` to the ISOLATED-world overlay. It never reads page data other
 * than the public MediaSession API and never accepts commands from the page.
 */
interface BridgeEnvelope {
  __lvx: true;
  v: 1;
  kind: 'media-session';
  seq: number;
  wallMs: number;
  metadata: { title: string; artist: string; album: string; artwork: string };
  playbackState: string;
  hasPosition: boolean;
  positionMs?: number;
  durationMs?: number;
  playbackRate?: number;
}

interface PositionStateLike {
  duration?: number;
  playbackRate?: number;
  position?: number;
}

(function installBridge(): void {
  const w = window as unknown as Record<string, unknown>;
  if (w.__lvxBridgeV1) return;
  try {
    Object.defineProperty(w, '__lvxBridgeV1', { value: true, configurable: false, enumerable: false });
  } catch {
    w.__lvxBridgeV1 = true;
  }

  let seq = 0;
  let lastSignature = '';
  let lastPostAt = 0;
  /** While loaded, re-post at least this often so a late subscriber (overlay) still gets the snapshot. */
  const HEARTBEAT_MS = 1000;
  let positionSampleAt = 0;
  let latestPosition: { positionMs: number; durationMs: number; playbackRate: number; wallMs: number } | null = null;

  function readSession(): MediaSession | null {
    try {
      return typeof navigator !== 'undefined' && 'mediaSession' in navigator ? navigator.mediaSession : null;
    } catch {
      return null;
    }
  }

  function artworkUrl(meta: MediaMetadata | null): string {
    if (!meta || !meta.artwork || meta.artwork.length === 0) return '';
    const first = meta.artwork[0];
    return first && typeof first.src === 'string' ? first.src : '';
  }

  function snapshot(): Omit<BridgeEnvelope, '__lvx' | 'v' | 'kind' | 'seq'> | null {
    const session = readSession();
    if (!session) return null;
    const meta = session.metadata;
    const playbackState = typeof session.playbackState === 'string' ? session.playbackState : 'none';
    const hasPosition = latestPosition !== null && Date.now() - positionSampleAt < 4000;
    const env: Omit<BridgeEnvelope, '__lvx' | 'v' | 'kind' | 'seq'> = {
      wallMs: Date.now(),
      metadata: {
        title: meta && typeof meta.title === 'string' ? meta.title : '',
        artist: meta && typeof meta.artist === 'string' ? meta.artist : '',
        album: meta && typeof meta.album === 'string' ? meta.album : '',
        artwork: artworkUrl(meta),
      },
      playbackState,
      hasPosition,
    };
    if (latestPosition && hasPosition) {
      // If no fresh setPositionState arrived, project the last anchored sample forward so the
      // overlay clock never receives stale positions with a fresh wall timestamp.
      const elapsed = Math.max(0, Date.now() - latestPosition.wallMs);
      const projected =
        playbackState === 'playing' ? latestPosition.positionMs + elapsed * latestPosition.playbackRate : latestPosition.positionMs;
      env.positionMs = latestPosition.durationMs > 0 ? Math.min(projected, latestPosition.durationMs) : projected;
      env.durationMs = latestPosition.durationMs;
      env.playbackRate = latestPosition.playbackRate;
    }
    return env;
  }

  function post(force: boolean): void {
    try {
      const snap = snapshot();
      if (!snap) return;
      const sig = JSON.stringify([
        snap.metadata,
        snap.playbackState,
        snap.hasPosition,
        snap.hasPosition ? Math.round((snap.positionMs ?? 0) / 100) : null,
        snap.durationMs,
        snap.playbackRate,
      ]);
      const now = Date.now();
      const heartbeatDue = now - lastPostAt >= HEARTBEAT_MS;
      if (!force && !heartbeatDue && sig === lastSignature) return;
      lastSignature = sig;
      lastPostAt = now;
      seq += 1;
      const envelope: BridgeEnvelope = { __lvx: true, v: 1, kind: 'media-session', seq, ...snap };
      window.postMessage(envelope, '*');
    } catch {
      // Never break page scripts
    }
  }

  // Hook setPositionState on the instance if configurable, otherwise on the prototype.
  try {
    const session = readSession();
    if (session) {
      const original = session.setPositionState?.bind(session);
      if (typeof original === 'function') {
        const patched = function patchedSetPositionState(state?: PositionStateLike): void {
          try {
            if (state && typeof state === 'object') {
              const position = Number(state.position);
              const duration = Number(state.duration);
              const rate = Number(state.playbackRate);
              if (Number.isFinite(position)) {
                const now = Date.now();
                // A new explicit call is a fresh anchor even if the numbers repeat.
                latestPosition = {
                  positionMs: Math.max(0, position * 1000),
                  durationMs: Number.isFinite(duration) && duration > 0 ? duration * 1000 : latestPosition?.durationMs ?? 0,
                  playbackRate: Number.isFinite(rate) && rate > 0 ? rate : 1,
                  wallMs: now,
                };
                positionSampleAt = now;
              }
            }
          } catch {
            // ignore malformed page state
          }
          const result = original(state as MediaPositionState | undefined);
          post(true);
          return result;
        };
        try {
          session.setPositionState = patched as MediaSession['setPositionState'];
        } catch {
          const proto = Object.getPrototypeOf(session) as MediaSession;
          if (proto && typeof proto.setPositionState === 'function') {
            const protoOriginal = proto.setPositionState;
            proto.setPositionState = function (this: MediaSession, state?: MediaPositionState): void {
              if (this === session) return patched(state as PositionStateLike | undefined);
              return protoOriginal.call(this, state);
            };
          }
        }
      }
    }
  } catch {
    // polling still covers metadata/playbackState
  }

  try {
    // Immediate first post so an already-populated session is picked up without waiting.
    post(true);
    setInterval(() => post(false), 500);
  } catch {
    // ignore
  }
})();
