import { render } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { PopupRequest, PopupResponse, PopupState } from '../core/messaging';
import type { Platform } from '../core/platform';
import { THEMES } from '../overlay/themes/tokens';

const PLATFORM_LABEL: Record<Platform, string> = {
  ytmusic: 'YouTube Music',
  youtube: 'YouTube',
  spotify: 'Spotify',
  soundcloud: 'SoundCloud',
  generic: 'Web page',
};

const POLL_MS = 1500;

async function sendPopup(req: PopupRequest): Promise<PopupResponse> {
  try {
    const res = (await chrome.runtime.sendMessage(req)) as unknown;
    if (res && typeof res === 'object' && typeof (res as PopupResponse).ok === 'boolean') {
      return res as PopupResponse;
    }
    return { ok: false, error: 'No response from Kinetic Lyrics background.' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Could not reach Kinetic Lyrics.' };
  }
}

function formatOffset(ms: number): string {
  const rounded = Math.round(ms);
  if (rounded === 0) return '0 ms';
  return `${rounded > 0 ? '+' : ''}${rounded} ms`;
}

async function activeTabId(): Promise<number | null> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return typeof tab?.id === 'number' ? tab.id : null;
  } catch {
    return null;
  }
}

function Popup() {
  const [tabId, setTabId] = useState<number | null>(null);
  const [tabResolved, setTabResolved] = useState(false);
  const [state, setState] = useState<PopupState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tabRef = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    const id = tabRef.current;
    if (id === null) return;
    const res = await sendPopup({ type: 'lvx:popup:state', tabId: id });
    if (res.state) setState(res.state);
    if (!res.ok && res.error) setError(res.error);
  }, []);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setInterval> | null = null;
    void (async () => {
      const id = await activeTabId();
      if (!alive) return;
      tabRef.current = id;
      setTabId(id);
      setTabResolved(true);
      if (id === null) {
        setError('No active tab found.');
        return;
      }
      const res = await sendPopup({ type: 'lvx:popup:state', tabId: id });
      if (!alive) return;
      if (res.state) setState(res.state);
      if (!res.ok && res.error) setError(res.error);
      timer = setInterval(() => {
        void refresh();
      }, POLL_MS);
    })();

    const onStorage = (): void => {
      void refresh();
    };
    try {
      chrome.storage.onChanged.addListener(onStorage);
    } catch {
      // ignore
    }
    return () => {
      alive = false;
      if (timer !== null) clearInterval(timer);
      try {
        chrome.storage.onChanged.removeListener(onStorage);
      } catch {
        // ignore
      }
    };
  }, [refresh]);

  const run = useCallback(
    async (req: PopupRequest) => {
      if (tabRef.current === null) return;
      setBusy(true);
      setError(null);
      const res = await sendPopup(req);
      setBusy(false);
      if (res.state) setState(res.state);
      if (!res.ok) setError(res.error ?? 'Something went wrong.');
    },
    [],
  );

  const toggle = useCallback(() => {
    if (tabRef.current === null) return;
    void run({ type: 'lvx:popup:toggle', tabId: tabRef.current });
  }, [run]);

  const onTheme = useCallback(
    (theme: string) => {
      if (tabRef.current === null) return;
      const valid = Object.prototype.hasOwnProperty.call(THEMES, theme);
      if (!valid) return;
      void run({ type: 'lvx:popup:set-theme', tabId: tabRef.current, theme: theme as PopupState['theme'] });
    },
    [run],
  );

  const onNudge = useCallback(
    (deltaMs: number) => {
      if (tabRef.current === null) return;
      void run({ type: 'lvx:popup:nudge', tabId: tabRef.current, deltaMs });
    },
    [run],
  );

  const onResetSync = useCallback(() => {
    if (tabRef.current === null) return;
    void run({ type: 'lvx:popup:sync-now', tabId: tabRef.current });
  }, [run]);

  const onRetry = useCallback(() => {
    if (tabRef.current === null) return;
    void run({ type: 'lvx:popup:retry', tabId: tabRef.current });
  }, [run]);

  const openSettings = useCallback(() => {
    try {
      void chrome.runtime.openOptionsPage().then(
        () => window.close(),
        () => {
          void chrome.runtime.sendMessage({ type: 'lvx:open-options' } satisfies PopupRequest);
          window.close();
        },
      );
    } catch {
      window.close();
    }
  }, []);

  if (!tabResolved) {
    return (
      <main class="pop" aria-busy="true">
        <header class="pop-head">
          <div class="pop-brand">
            <span class="pop-logo" aria-hidden="true">
              K
            </span>
            Kinetic Lyrics
          </div>
        </header>
        <section class="pop-card">
          <div class="pop-status" data-kind="info">
            <span class="pop-status-dot" aria-hidden="true" />
            <span class="pop-status-text">Reading active tab…</span>
          </div>
        </section>
      </main>
    );
  }

  const s = state;
  const active = s?.active === true;
  const platform = s?.platform ?? 'generic';
  const status = s?.status ?? (tabId === null ? 'No active tab' : 'Loading…');
  const statusKind = s?.statusKind ?? 'info';
  const track = s?.track ?? null;
  const offsetMs = s?.offsetMs ?? 0;
  const canInject = s?.canInject !== false && tabId !== null;
  const showRetry = active && statusKind === 'error';

  return (
    <main class="pop">
      <header class="pop-head">
        <div class="pop-brand">
          <span class="pop-logo" aria-hidden="true">
            K
          </span>
          Kinetic Lyrics
        </div>
        <span class="pop-site" data-active={active ? 'true' : 'false'}>
          <span class="pop-site-dot" aria-hidden="true" />
          {PLATFORM_LABEL[platform]}
        </span>
      </header>

      <section class="pop-card" aria-label="Now playing">
        <div class="pop-card-top">
          <div class="pop-track">
            <div class="pop-eyebrow">{track ? 'Now playing' : 'Session'}</div>
            <div class="pop-track-title" title={track?.title ?? ''}>
              {track ? track.title : 'No session on this tab'}
            </div>
            <div class="pop-track-artist">{track ? track.artist || 'Unknown artist' : 'Start a song, then show lyrics.'}</div>
          </div>
          <span class="pop-state-pill" data-active={active ? 'true' : 'false'}>
            {active ? 'On' : 'Off'}
          </span>
        </div>

        <div class="pop-status" data-kind={statusKind} role="status" aria-live="polite">
          <span class="pop-status-dot" aria-hidden="true" />
          <span class="pop-status-text" title={status}>
            {status}
          </span>
          {showRetry && (
            <button type="button" class="pop-link-btn" disabled={busy} onClick={onRetry}>
              Retry
            </button>
          )}
        </div>

        <button
          type="button"
          class={`pop-toggle${active ? ' is-active' : ''}`}
          disabled={busy || !canInject}
          aria-pressed={active}
          onClick={toggle}
        >
          {active ? 'Hide lyrics' : canInject ? 'Show lyrics' : 'Unavailable on this page'}
        </button>
      </section>

      {error && (
        <div class="pop-error" role="alert">
          {error}
        </div>
      )}

      {active && s && (
        <section class="pop-card pop-controls" aria-label="Quick controls">
          <div>
            <div class="pop-label" id="pop-theme-label">
              Theme
            </div>
            <select
              class="pop-select"
              aria-labelledby="pop-theme-label"
              value={s.theme}
              disabled={busy}
              onChange={(e) => onTheme((e.currentTarget as HTMLSelectElement).value)}
            >
              {s.themes.map((id) => (
                <option key={id} value={id}>
                  {THEMES[id]?.label ?? id}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div class="pop-row">
              <div class="pop-label" id="pop-sync-label">
                Sync offset
              </div>
              <button type="button" class="pop-reset-btn" disabled={busy || offsetMs === 0} onClick={onResetSync}>
                Reset sync
              </button>
            </div>
            <div class="pop-nudge" role="group" aria-labelledby="pop-sync-label">
              <button
                type="button"
                class="pop-nudge-btn"
                aria-label="Lyrics 80 milliseconds earlier"
                title="Earlier ( [ )"
                disabled={busy}
                onClick={() => onNudge(-80)}
              >
                -80 ms
              </button>
              <span class="pop-nudge-value" aria-live="polite">
                {formatOffset(offsetMs)}
              </span>
              <button
                type="button"
                class="pop-nudge-btn"
                aria-label="Lyrics 80 milliseconds later"
                title="Later ( ] )"
                disabled={busy}
                onClick={() => onNudge(80)}
              >
                +80 ms
              </button>
            </div>
          </div>
        </section>
      )}

      <footer class="pop-foot">
        <button type="button" class="pop-settings-btn" onClick={openSettings}>
          <span aria-hidden="true">⚙</span> Settings
        </button>
        <div class="pop-shortcut">
          Toggle overlay
          <br />
          <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>L</kbd>
        </div>
      </footer>
    </main>
  );
}

const root = document.getElementById('app');
if (root) render(<Popup />, root);
