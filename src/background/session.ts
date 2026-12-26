import type { PopupTrack } from '../core/messaging';
import type { TrackHints } from '../core/track/hints';
import type { StorageAreaLike } from '../core/storage';

export const SESSIONS_KEY = 'lvx.v2.sessions';

export type SessionStatusKind = 'info' | 'warning' | 'error' | 'synced';

export interface Session {
  tabId: number;
  active: boolean;
  status: string;
  statusKind: SessionStatusKind;
  track: PopupTrack | null;
  trackKey: string;
  hints: TrackHints | null;
  requestId: number;
  retryAttempt: number;
  retryTimer: ReturnType<typeof setTimeout> | null;
  controller: AbortController | null;
}

interface PersistedSession {
  active: boolean;
  status: string;
  statusKind: SessionStatusKind;
  track: PopupTrack | null;
  trackKey: string;
  hints: TrackHints | null;
}

function newSession(tabId: number): Session {
  return {
    tabId,
    active: false,
    status: 'Idle',
    statusKind: 'info',
    track: null,
    trackKey: '',
    hints: null,
    requestId: 0,
    retryAttempt: 0,
    retryTimer: null,
    controller: null,
  };
}

/**
 * Per-tab session registry. Minimal session state is persisted in chrome.storage.session so popup
 * state survives service-worker restarts.
 */
export class SessionStore {
  private sessions = new Map<number, Session>();
  private readonly area: StorageAreaLike | null;

  constructor(area: StorageAreaLike | null = null) {
    this.area = area;
  }

  async load(): Promise<void> {
    if (!this.area) return;
    try {
      const all = await this.area.get(SESSIONS_KEY);
      const raw = all[SESSIONS_KEY];
      if (!raw || typeof raw !== 'object') return;
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        const tabId = Number(k);
        if (!Number.isFinite(tabId) || !v || typeof v !== 'object') continue;
        const p = v as Partial<PersistedSession>;
        if (p.active !== true) continue;
        const s = this.ensure(tabId);
        s.active = true;
        s.status = typeof p.status === 'string' ? p.status : 'Reconnecting…';
        s.statusKind =
          p.statusKind === 'synced' || p.statusKind === 'error' || p.statusKind === 'warning' ? p.statusKind : 'info';
        s.trackKey = typeof p.trackKey === 'string' ? p.trackKey : '';
        s.track = p.track && typeof p.track === 'object' ? p.track : null;
        s.hints = p.hints && typeof p.hints === 'object' ? p.hints : null;
      }
    } catch {
      // ignore corrupt session state
    }
  }

  ensure(tabId: number): Session {
    let s = this.sessions.get(tabId);
    if (!s) {
      s = newSession(tabId);
      this.sessions.set(tabId, s);
    }
    return s;
  }

  get(tabId: number): Session | undefined {
    return this.sessions.get(tabId);
  }

  /** Remove the session, cancel its in-flight request/timer and persist. */
  deactivate(tabId: number): void {
    const s = this.sessions.get(tabId);
    if (!s) return;
    if (s.retryTimer) clearTimeout(s.retryTimer);
    s.retryTimer = null;
    s.controller?.abort();
    s.controller = null;
    s.active = false;
    this.sessions.delete(tabId);
    this.persist();
  }

  persist(): void {
    if (!this.area) return;
    const obj: Record<string, PersistedSession> = {};
    for (const [id, s] of this.sessions) {
      if (!s.active) continue;
      obj[String(id)] = {
        active: true,
        status: s.status,
        statusKind: s.statusKind,
        track: s.track,
        trackKey: s.trackKey,
        hints: s.hints,
      };
    }
    try {
      void Promise.resolve(this.area.set({ [SESSIONS_KEY]: obj })).catch(() => undefined);
    } catch {
      // ignore
    }
  }

  activeTabIds(): number[] {
    return Array.from(this.sessions.values())
      .filter((s) => s.active)
      .map((s) => s.tabId);
  }
}
