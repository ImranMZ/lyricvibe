import { createOverlayApp, type OverlayApp } from './app';

interface OverlayGlobal {
  __lvxOverlayV2?: { app: OverlayApp | null; liveness: number | null };
}

/**
 * Content-script entry. Idempotent per page: injects exactly one overlay app and tears it
 * down if the extension context is invalidated (reload/disable/update) while the page stays open.
 */
(function main(): void {
  const g = globalThis as unknown as OverlayGlobal;
  if (g.__lvxOverlayV2) return;
  // Avoid injecting over non-HTML documents (PDF viewer, plain text, etc.).
  if (!document.documentElement || !document.body) return;

  let app: OverlayApp | null = null;
  let liveness: number | null = null;

  const cleanup = (): void => {
    if (liveness !== null) clearInterval(liveness);
    liveness = null;
    const current = app;
    app = null;
    if (current) {
      try {
        current.destroy();
      } catch {
        // already torn down
      }
    }
  };

  const handle: { app: OverlayApp | null; liveness: number | null; destroy?: () => void } = {
    app: null,
    liveness: null,
    destroy: cleanup,
  };
  g.__lvxOverlayV2 = handle;

  try {
    app = createOverlayApp();
    handle.app = app;
    void app.start();
  } catch (err) {
    console.warn('[LyricVibe] overlay failed to start', err);
    cleanup();
    return;
  }

  liveness = window.setInterval(() => {
    try {
      // Accessing runtime.id throws once the extension context is invalidated.
      if (!chrome.runtime?.id) throw new Error('runtime invalidated');
    } catch {
      cleanup();
    }
  }, 2000);
  handle.liveness = liveness;

  window.addEventListener('pagehide', cleanup, { once: true });
})();
