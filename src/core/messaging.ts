import type { LyricsPayload } from './lyrics/model';
import type { Platform } from './platform';
import type { LyricsProvider } from './lyrics/model';
import { sanitizeHints, type TrackHints } from './track/hints';
import { THEME_IDS, type ThemeId } from './themes';

export type TrackChangeReason = 'metadata' | 'dom' | 'media' | 'url' | 'user';
export type ErrorKind = 'not-found' | 'api' | 'detect' | 'generic';

/** Messages sent from the overlay content script to the background service worker. */
export type OverlayToBg =
  | { type: 'lvx:overlay:ready'; hints: TrackHints }
  | { type: 'lvx:track-changed'; hints: TrackHints; reason: TrackChangeReason }
  | { type: 'lvx:seek'; trackKey: string; positionMs: number }
  | { type: 'lvx:stopped'; manual: boolean }
  | { type: 'lvx:retry'; hints?: TrackHints };

/** Messages sent from the background to the overlay. */
export type BgToOverlay =
  | { type: 'lvx:status'; text: string; kind: 'info' | 'warning' }
  | { type: 'lvx:lyrics'; requestId: number; payload: LyricsPayload }
  | {
      type: 'lvx:error';
      requestId: number;
      kind: ErrorKind;
      text: string;
      canRetry: boolean;
      retryAfterMs?: number;
    }
  | { type: 'lvx:stop' };

export interface PopupTrack {
  title: string;
  artist: string;
}

export interface PopupState {
  active: boolean;
  status: string;
  statusKind: 'info' | 'warning' | 'error' | 'synced';
  track: PopupTrack | null;
  theme: ThemeId;
  themes: readonly ThemeId[];
  offsetMs: number;
  canInject: boolean;
  platform: Platform;
}

export interface CacheSummary {
  trackKey: string;
  title: string;
  artist: string;
  provider: LyricsProvider;
  synced: boolean;
  cachedAt: number;
  bytes: number;
}

export interface OffsetSummary {
  trackKey: string;
  offsetMs: number;
}

export type PopupRequest =
  | { type: 'lvx:popup:state'; tabId: number }
  | { type: 'lvx:popup:toggle'; tabId: number }
  | { type: 'lvx:popup:set-theme'; tabId: number; theme: ThemeId }
  | { type: 'lvx:popup:nudge'; tabId: number; deltaMs: number }
  | { type: 'lvx:popup:sync-now'; tabId: number }
  | { type: 'lvx:popup:retry'; tabId: number }
  | { type: 'lvx:open-options'; section?: string }
  | { type: 'lvx:cache:list' }
  | { type: 'lvx:cache:delete'; trackKey: string }
  | { type: 'lvx:cache:clear' }
  | { type: 'lvx:offsets:list' }
  | { type: 'lvx:offsets:clear-all' }
  | { type: 'lvx:offsets:reset'; trackKey: string };

export interface PopupResponse {
  ok: boolean;
  error?: string;
  state?: PopupState;
  cache?: CacheSummary[];
  offsets?: OffsetSummary[];
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function hasType(v: unknown): v is Record<string, unknown> & { type: string } {
  return isRecord(v) && typeof v.type === 'string';
}

function num(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

export function isOverlayToBg(msg: unknown): msg is OverlayToBg {
  if (!hasType(msg)) return false;
  switch (msg.type) {
    case 'lvx:overlay:ready':
    case 'lvx:track-changed':
      return isRecord(msg.hints);
    case 'lvx:seek':
      return typeof msg.trackKey === 'string' && num(msg.positionMs);
    case 'lvx:stopped':
      return typeof msg.manual === 'boolean';
    case 'lvx:retry':
      return msg.hints === undefined || isRecord(msg.hints);
    default:
      return false;
  }
}

export function isBgToOverlay(msg: unknown): msg is BgToOverlay {
  if (!hasType(msg)) return false;
  switch (msg.type) {
    case 'lvx:status':
      return typeof msg.text === 'string' && (msg.kind === 'info' || msg.kind === 'warning');
    case 'lvx:lyrics':
      return num(msg.requestId) && isRecord(msg.payload) && isRecord((msg.payload as Record<string, unknown>).track);
    case 'lvx:error':
      return (
        num(msg.requestId) &&
        typeof msg.kind === 'string' &&
        typeof msg.text === 'string' &&
        typeof msg.canRetry === 'boolean'
      );
    case 'lvx:stop':
      return true;
    default:
      return false;
  }
}

export function isPopupRequest(msg: unknown): msg is PopupRequest {
  if (!hasType(msg)) return false;
  switch (msg.type) {
    case 'lvx:popup:state':
    case 'lvx:popup:toggle':
    case 'lvx:popup:sync-now':
    case 'lvx:popup:retry':
      return num(msg.tabId);
    case 'lvx:popup:set-theme':
      return num(msg.tabId) && typeof msg.theme === 'string' && (THEME_IDS as readonly string[]).includes(msg.theme);
    case 'lvx:popup:nudge':
      return num(msg.tabId) && num(msg.deltaMs);
    case 'lvx:open-options':
      return msg.section === undefined || typeof msg.section === 'string';
    case 'lvx:cache:list':
    case 'lvx:cache:clear':
    case 'lvx:offsets:list':
    case 'lvx:offsets:clear-all':
      return true;
    case 'lvx:cache:delete':
    case 'lvx:offsets:reset':
      return typeof msg.trackKey === 'string' && msg.trackKey.length > 0;
    default:
      return false;
  }
}

/** Safe overlay message parsing (sanitizes hints). */
export function parseOverlayToBg(msg: unknown): OverlayToBg | null {
  if (!isOverlayToBg(msg)) return null;
  if (msg.type === 'lvx:overlay:ready') return { type: msg.type, hints: sanitizeHints(msg.hints) };
  if (msg.type === 'lvx:track-changed') {
    const reasons: TrackChangeReason[] = ['metadata', 'dom', 'media', 'url', 'user'];
    const reason = reasons.includes(msg.reason as TrackChangeReason) ? (msg.reason as TrackChangeReason) : 'dom';
    return { type: msg.type, hints: sanitizeHints(msg.hints), reason };
  }
  if (msg.type === 'lvx:retry') {
    return msg.hints ? { type: msg.type, hints: sanitizeHints(msg.hints) } : { type: 'lvx:retry' };
  }
  return msg;
}

export function isPopupResponse(v: unknown): v is PopupResponse {
  return isRecord(v) && typeof v.ok === 'boolean';
}
