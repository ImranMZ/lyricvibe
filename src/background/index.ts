import {
  isPopupRequest,
  parseOverlayToBg,
  type BgToOverlay,
  type PopupRequest,
  type PopupResponse,
  type PopupState,
} from '../core/messaging';
import { detectPlatform } from '../core/platform';
import { DEFAULT_THEME, THEME_IDS } from '../core/themes';
import {
  TEST_LYRICS_KEY,
  clearAllOffsets,
  clearOffset,
  defaultLocalArea,
  defaultSessionArea,
  getOffset,
  getSettings,
  listOffsets,
  migrateV1,
  saveSettings,
  sanitizeSettings,
  setOffset,
  SETTINGS_KEY,
} from '../core/storage';
import { buildTrackFields } from '../core/track/normalize';
import type { TrackHints } from '../core/track/hints';
import { providerLabel, type LyricsPayload } from '../core/lyrics/model';
import { LyricsCache } from '../core/cache/lyricsCache';
import { NegativeCache } from '../core/cache/negativeCache';
import { CircuitBreaker } from './health';
import { getLyricsForTrack } from './orchestrator';
import { injectBridge, injectOverlay, sendToTab } from './inject';
import { SessionStore, type Session, type SessionStatusKind } from './session';

const RETRY_DELAYS_MS = [10_000, 20_000, 40_000];
const MAX_OFFSET_MS = 3000;

const cache = new LyricsCache({ local: defaultLocalArea(), session: defaultSessionArea() });
const negative = new NegativeCache({ area: defaultSessionArea() });
const breakers = {
  lrclib: new CircuitBreaker({ name: 'lrclib', threshold: 5, cooldownMs: 30_000 }),
  ovh: new CircuitBreaker({ name: 'lyrics.ovh', threshold: 5, cooldownMs: 30_000 }),
  netease: new CircuitBreaker({ name: 'netease', threshold: 5, cooldownMs: 30_000 }),
};
const store = new SessionStore(defaultSessionArea());

const ready: Promise<void> = (async () => {
  try {
    await migrateV1();
  } catch {
    // migration is best-effort
  }
  try {
    await negative.load();
  } catch {
    // ignore
  }
  await store.load();
})();

function isInjectableUrl(url: string | undefined): boolean {
  if (!url) return false;
  return /^https?:\/\//i.test(url) || /^file:\/\//i.test(url);
}

async function setStatus(tabId: number, session: Session, text: string, kind: SessionStatusKind): Promise<void> {
  session.status = text;
  session.statusKind = kind;
  store.persist();
  const msg: BgToOverlay = { type: 'lvx:status', text, kind: kind === 'warning' || kind === 'error' ? 'warning' : 'info' };
  await sendToTab(tabId, msg);
}

async function sendLyrics(tabId: number, requestId: number, payload: LyricsPayload): Promise<void> {
  await sendToTab(tabId, { type: 'lvx:lyrics', requestId, payload } satisfies BgToOverlay);
}

async function sendError(
  tabId: number,
  requestId: number,
  kind: 'not-found' | 'api' | 'detect' | 'generic',
  text: string,
  canRetry: boolean,
  retryAfterMs?: number,
): Promise<void> {
  await sendToTab(tabId, {
    type: 'lvx:error',
    requestId,
    kind,
    text,
    canRetry,
    retryAfterMs,
  } satisfies BgToOverlay);
}

function clearPending(session: Session): void {
  if (session.retryTimer) {
    clearTimeout(session.retryTimer);
    session.retryTimer = null;
  }
  session.controller?.abort();
  session.controller = null;
}

function scheduleRetry(tabId: number, session: Session, attempt: number): number {
  const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
  if (session.retryTimer) clearTimeout(session.retryTimer);
  session.retryTimer = setTimeout(() => {
    session.retryTimer = null;
    const hints = session.hints;
    if (!session.active || !hints) return;
    void handleTrack(tabId, hints, { force: true });
  }, delay);
  return delay;
}

async function handleTrack(tabId: number, hints: TrackHints, _opts: { force?: boolean } = {}): Promise<void> {
  await ready;
  const session = store.ensure(tabId);
  session.hints = hints;
  const fields = buildTrackFields({
    title: hints.title,
    artist: hints.artist,
    album: hints.album,
    pageTitle: hints.pageTitle,
    url: hints.url,
  });
  session.trackKey = hints.trackKey || fields.trackKey;
  session.track = { title: fields.title || fields.cleanTitle || 'Unknown track', artist: fields.artist };
  clearPending(session);
  session.requestId += 1;
  const requestId = session.requestId;
  const ac = new AbortController();
  session.controller = ac;
  store.persist();

  // E2E fixture hook: a local payload injected through storage avoids all network access.
  if (hints.url.includes('lvxTest=1')) {
    try {
      const all = await defaultLocalArea().get(TEST_LYRICS_KEY);
      const test = all[TEST_LYRICS_KEY] as LyricsPayload | undefined;
      if (session.requestId !== requestId || !session.active) return;
      if (test && test.track) {
        await sendLyrics(tabId, requestId, test);
        await setStatus(tabId, session, `Synced · ${providerLabel(test.track.provider)}`, 'synced');
        return;
      }
    } catch {
      // fall through to the real pipeline
    }
  }

  await setStatus(tabId, session, 'Detecting song…', 'info');

  let neteaseEnabled = true;
  try {
    neteaseEnabled = (await getSettings()).neteaseEnabled;
  } catch {
    // fall back to the default (enabled)
  }
  const outcome = await getLyricsForTrack(hints, {
    cache,
    negative,
    breakers,
    detectTimeoutMs: 28_000,
    neteaseEnabled,
  });

  if (session.requestId !== requestId || !session.active) return;
  if (outcome.ok) {
    const payload = outcome.payload;
    await sendLyrics(tabId, requestId, payload);
    const plainOnly = !payload.track.synced && payload.rawPlain.trim().length > 0;
    const status = payload.track.synced
      ? `Synced · ${providerLabel(payload.track.provider)}`
      : plainOnly
        ? `Plain fallback · ${providerLabel(payload.track.provider)}`
        : `Plain fallback · ${providerLabel(payload.track.provider)}`;
    session.retryAttempt = 0;
    await setStatus(tabId, session, status, 'synced');
    return;
  }
  if (outcome.kind === 'not-found') {
    const name = fields.cleanTitle || fields.title;
    const text = name ? `No lyrics found for “${name}”.` : 'No lyrics found for this track.';
    await setStatus(tabId, session, 'No lyrics found', 'error');
    await sendError(tabId, requestId, 'not-found', text, false);
    return;
  }
  if (outcome.code === 'ABORTED') return;
  const attempt = session.retryAttempt;
  session.retryAttempt += 1;
  const retryAfterMs = scheduleRetry(tabId, session, attempt);
  const text = `Lyrics service unavailable (${outcome.code}). Retrying automatically…`;
  await setStatus(tabId, session, 'Lyrics service unavailable', 'error');
  await sendError(tabId, requestId, 'api', text, true, retryAfterMs);
}

async function activateTab(tabId: number): Promise<void> {
  await ready;
  let url: string | undefined;
  try {
    const tab = await chrome.tabs.get(tabId);
    url = tab.url;
  } catch {
    // tab lookup failed; attempt injection anyway
  }
  if (url !== undefined && !isInjectableUrl(url)) {
    throw new Error('LyricVibe cannot run on this page (browser or extension pages are restricted).');
  }
  await injectBridge(tabId);
  await injectOverlay(tabId);
  const session = store.ensure(tabId);
  session.active = true;
  if (session.status === 'Idle') session.status = 'Starting…';
  store.persist();
}

async function deactivateTab(tabId: number): Promise<void> {
  await ready;
  store.deactivate(tabId);
  await sendToTab(tabId, { type: 'lvx:stop' } satisfies BgToOverlay);
}

async function toggleTab(tabId: number): Promise<void> {
  await ready;
  const session = store.get(tabId);
  if (session?.active) await deactivateTab(tabId);
  else await activateTab(tabId);
}

async function getPopupState(tabId: number): Promise<PopupState> {
  await ready;
  let url = '';
  try {
    const tab = await chrome.tabs.get(tabId);
    url = tab.url ?? '';
  } catch {
    url = '';
  }
  const session = store.get(tabId);
  const settings = await getSettings();
  const offsetMs = session?.trackKey ? await getOffset(session.trackKey) : 0;
  return {
    active: !!session?.active,
    status: session?.status ?? 'Idle',
    statusKind: session?.statusKind ?? 'info',
    track: session?.track ?? null,
    theme: settings.theme || DEFAULT_THEME,
    themes: THEME_IDS,
    offsetMs,
    canInject: url ? isInjectableUrl(url) : true,
    platform: detectPlatform(url),
  };
}

async function handlePopupRequest(msg: PopupRequest): Promise<PopupResponse> {
  await ready;
  switch (msg.type) {
    case 'lvx:popup:state':
      return { ok: true, state: await getPopupState(msg.tabId) };
    case 'lvx:popup:toggle': {
      try {
        await toggleTab(msg.tabId);
        return { ok: true, state: await getPopupState(msg.tabId) };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err), state: await getPopupState(msg.tabId) };
      }
    }
    case 'lvx:popup:set-theme': {
      await saveSettings({ theme: msg.theme });
      return { ok: true, state: await getPopupState(msg.tabId) };
    }
    case 'lvx:popup:nudge': {
      const session = store.get(msg.tabId);
      if (session?.trackKey) {
        const next = Math.max(-MAX_OFFSET_MS, Math.min(MAX_OFFSET_MS, (await getOffset(session.trackKey)) + msg.deltaMs));
        await setOffset(session.trackKey, next);
      }
      return { ok: true, state: await getPopupState(msg.tabId) };
    }
    case 'lvx:popup:sync-now': {
      const session = store.get(msg.tabId);
      if (session?.trackKey) await clearOffset(session.trackKey);
      return { ok: true, state: await getPopupState(msg.tabId) };
    }
    case 'lvx:popup:retry': {
      const session = store.get(msg.tabId);
      if (session?.hints) {
        session.retryAttempt = 0;
        void handleTrack(msg.tabId, session.hints, { force: true });
      }
      return { ok: true, state: await getPopupState(msg.tabId) };
    }
    case 'lvx:open-options': {
      await chrome.runtime.openOptionsPage();
      return { ok: true };
    }
    case 'lvx:cache:list':
      return { ok: true, cache: await cache.list() };
    case 'lvx:cache:delete': {
      await cache.delete(msg.trackKey);
      return { ok: true, cache: await cache.list() };
    }
    case 'lvx:cache:clear': {
      await cache.clear();
      await negative.clear();
      return { ok: true, cache: [] };
    }
    case 'lvx:offsets:list':
      return { ok: true, offsets: await listOffsets() };
    case 'lvx:offsets:clear-all': {
      await clearAllOffsets();
      return { ok: true, offsets: [] };
    }
    case 'lvx:offsets:reset': {
      await clearOffset(msg.trackKey);
      return { ok: true, offsets: await listOffsets() };
    }
    default:
      return { ok: false, error: 'Unknown popup request' };
  }
}

async function handleMessage(msg: unknown, sender: chrome.runtime.MessageSender): Promise<PopupResponse> {
  if (msg && typeof msg === 'object' && (msg as { __lvx?: unknown }).__lvx === true) {
    // bridge traffic is handled by the overlay, never by the background
    return { ok: true };
  }
  if (isPopupRequest(msg)) return handlePopupRequest(msg);
  const overlay = parseOverlayToBg(msg);
  if (!overlay) return { ok: false, error: 'Unknown message' };
  const tabId = sender.tab?.id;
  switch (overlay.type) {
    case 'lvx:overlay:ready': {
      if (tabId === undefined) return { ok: false, error: 'No tab' };
      await ready;
      const session = store.ensure(tabId);
      session.active = true;
      session.status = 'Detecting song…';
      session.statusKind = 'info';
      void handleTrack(tabId, overlay.hints);
      return { ok: true };
    }
    case 'lvx:track-changed': {
      if (tabId === undefined) return { ok: false, error: 'No tab' };
      await ready;
      const session = store.ensure(tabId);
      session.active = true;
      void handleTrack(tabId, overlay.hints);
      return { ok: true };
    }
    case 'lvx:retry': {
      if (tabId === undefined || !overlay.hints) return { ok: true };
      await ready;
      const session = store.ensure(tabId);
      session.retryAttempt = 0;
      void handleTrack(tabId, overlay.hints, { force: true });
      return { ok: true };
    }
    case 'lvx:stopped': {
      if (tabId !== undefined) store.deactivate(tabId);
      return { ok: true };
    }
    case 'lvx:seek':
      return { ok: true };
    default:
      return { ok: false, error: 'Unknown message' };
  }
}

export function registerBackground(): void {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    void handleMessage(msg, sender).then(
      (res) => sendResponse(res),
      (err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
    );
    return true;
  });

  chrome.commands.onCommand.addListener((command, tab) => {
    if (command !== 'toggle-overlay') return;
    void (async () => {
      let tabId = tab?.id;
      if (tabId === undefined) {
        const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
        tabId = active?.id;
      }
      if (tabId === undefined) return;
      try {
        await toggleTab(tabId);
      } catch {
        // restricted page: nothing to do
      }
    })();
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    store.deactivate(tabId);
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.status === 'loading') {
      const s = store.get(tabId);
      if (s) store.deactivate(tabId);
    }
  });

  // Enabling NetEase should give songs that previously missed another chance right away.
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes[SETTINGS_KEY]) return;
    const before = sanitizeSettings(changes[SETTINGS_KEY].oldValue);
    const after = sanitizeSettings(changes[SETTINGS_KEY].newValue);
    if (!before.neteaseEnabled && after.neteaseEnabled) void negative.clear();
  });

  chrome.runtime.onInstalled.addListener(() => {
    void ready;
  });
}

void ready;
registerBackground();
