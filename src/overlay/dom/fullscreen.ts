/**
 * Keep the overlay host inside the active fullscreen element so lyrics remain visible over
 * fullscreen players (YouTube, Spotify web, HTML5 video). Restores to `<html>` on exit.
 */
export function attachFullscreenKeeper(host: HTMLElement, onFullscreenChange?: (active: boolean) => void): () => void {
  const relocate = (): void => {
    const fs = document.fullscreenElement as (Element & { shadowRoot?: ShadowRoot | null }) | null;
    const target: ParentNode = fs ? fs.shadowRoot ?? fs : document.documentElement;
    if (host.parentNode !== (target as Node)) {
      try {
        (target as Node).appendChild(host);
      } catch {
        // Some fullscreen elements reject children; keep current placement.
      }
    }
    onFullscreenChange?.(!!fs);
  };
  document.addEventListener('fullscreenchange', relocate, true);
  relocate();
  return () => document.removeEventListener('fullscreenchange', relocate, true);
}
