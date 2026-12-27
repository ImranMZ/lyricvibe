import { createOverlayApp, type OverlayApp } from './app';

interface OverlayHandle {
  app: OverlayApp | null;
  liveness: number | null;
  destroy?: () => void;
}

interface OverlayGlobal {
  __lvxOverlayV2?: OverlayHandle;
}

/**
 * Content-script entry. Keeps exactly one overlay app mounted per page. Re-injection replaces any
 * previous instance, so hiding the overlay (HUD close, Esc or the popup toggle) and turning it
 * back on works without refreshing the page. Tears itself down if the extension context is
 * invalidated (reload/disable/update) while the page stays open.
 */
(function main(): void {
  const g = globalThis as unknown as OverlayGlobal;
  // Avoid injecting over non-HTML documents (PDF viewer, plain text, etc.).
  if (!document.documentElement || !document.body) return;

  // Replace a stale instance left behind by a stopped overlay or an orphaned content script.
  const prev = g.__lvxOverlayV2;
  if (prev) {
    try {
      prev.destroy?.();
    } catch {
      // already torn down
    }
    if (g.__lvxOverlayV2 === prev) delete g.__lvxOverlayV2;
  }

  let app: OverlayApp | null = null;
  let liveness: number | null = null;

  const handle: OverlayHandle = {
    app: null,
    liveness: null,
  };

  const cleanup = (): void => {
    if (liveness !== null) clearInterval(liveness);
    liveness = null;
    if (g.__lvxOverlayV2 === handle) delete g.__lvxOverlayV2;
    const current = app;
    app = null;
    handle.app = null;
    if (current) {
      try {
        current.destroy();
      } catch {
        // already torn down
      }
    }
  };
  handle.destroy = cleanup;
  g.__lvxOverlayV2 = handle;

  try {
    app = createOverlayApp();
    handle.app = app;
    void app.start();
  } catch (err) {
    console.warn('[Kinetic Lyrics] overlay failed to start', err);
    cleanup();
    return;
  }

  liveness = window.setInterval(() => {
    try {
      // Accessing runtime.id throws once the extension context is invalidated.
      if (!chrome.runtime?.id) throw new Error('runtime invalidated');
      // The app can also stop on its own (HUD close, Esc, or the popup turn-off message).
      if (app && !app.isAlive()) {
        cleanup();
        return;
      }
    } catch {
      cleanup();
      return;
    }
    handle.liveness = liveness;
  }, 2000);
  handle.liveness = liveness;

  window.addEventListener('pagehide', cleanup, { once: true });
})();
