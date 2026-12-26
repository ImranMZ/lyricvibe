import type { BridgePositionSample } from '../core/sync/positionClock';

export interface BridgeMetadata {
  title: string;
  artist: string;
  album: string;
  artwork: string;
}

export interface BridgeMessage {
  kind: 'media-session';
  seq: number;
  wallMs: number;
  metadata: BridgeMetadata;
  playbackState: 'none' | 'paused' | 'playing';
  hasPosition: boolean;
  positionMs?: number;
  durationMs?: number;
  playbackRate?: number;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function finite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.slice(0, 500) : '';
}

/** Validate an untrusted window message and normalize it into a BridgeMessage. */
export function parseBridgeMessage(data: unknown): BridgeMessage | null {
  if (!isRecord(data)) return null;
  if (data.__lvx !== true || data.v !== 1 || data.kind !== 'media-session') return null;
  if (!finite(data.seq) || !finite(data.wallMs)) return null;
  if (!isRecord(data.metadata)) return null;
  const state = data.playbackState;
  if (state !== 'none' && state !== 'paused' && state !== 'playing') return null;
  const metaRaw = data.metadata;
  const metadata: BridgeMetadata = {
    title: str(metaRaw.title),
    artist: str(metaRaw.artist),
    album: str(metaRaw.album),
    artwork: str(metaRaw.artwork),
  };
  const hasPosition = data.hasPosition === true;
  const msg: BridgeMessage = {
    kind: 'media-session',
    seq: Math.floor(data.seq),
    wallMs: data.wallMs,
    metadata,
    playbackState: state,
    hasPosition: false,
  };
  if (hasPosition && finite(data.positionMs) && data.positionMs >= 0) {
    msg.hasPosition = true;
    msg.positionMs = data.positionMs;
    msg.durationMs = finite(data.durationMs) && data.durationMs >= 0 ? data.durationMs : 0;
    msg.playbackRate = finite(data.playbackRate) && data.playbackRate > 0 ? data.playbackRate : 1;
  }
  return msg;
}

export function toPositionSample(msg: BridgeMessage): BridgePositionSample | null {
  if (!msg.hasPosition || !finite(msg.positionMs)) return null;
  return {
    positionMs: msg.positionMs,
    durationMs: msg.durationMs ?? 0,
    playbackRate: msg.playbackRate ?? 1,
    playbackState: msg.playbackState,
    wallMs: msg.wallMs,
  };
}

/** Subscribe to validated bridge envelopes posted by the MAIN-world bridge. */
export function subscribeBridgeSamples(cb: (msg: BridgeMessage) => void, win: Window = window): () => void {
  let lastSeq = -1;
  const listener = (event: MessageEvent): void => {
    if (event.source !== win && event.source !== null) return;
    const msg = parseBridgeMessage(event.data);
    if (!msg) return;
    if (msg.seq <= lastSeq) return;
    lastSeq = msg.seq;
    try {
      cb(msg);
    } catch {
      // listeners must never break message pumping
    }
  };
  win.addEventListener('message', listener);
  return () => win.removeEventListener('message', listener);
}
