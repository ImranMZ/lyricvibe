/** Constructable stylesheet installation with a `<style>` fallback. */
export function installStyles(shadow: ShadowRoot, css: string): () => void {
  try {
    if (typeof CSSStyleSheet !== 'undefined' && 'replaceSync' in CSSStyleSheet.prototype) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      const existing = Array.from(shadow.adoptedStyleSheets ?? []);
      shadow.adoptedStyleSheets = [...existing, sheet];
      return () => {
        try {
          shadow.adoptedStyleSheets = Array.from(shadow.adoptedStyleSheets).filter((s) => s !== sheet);
        } catch {
          // shadow root gone
        }
      };
    }
  } catch {
    // fall through to style element
  }
  const style = document.createElement('style');
  style.textContent = css;
  shadow.appendChild(style);
  return () => style.remove();
}
