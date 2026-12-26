export interface KeyboardActions {
  /** True while lyrics are loaded/rendered (not on detecting or error screens). */
  lyricsActive: () => boolean;
  onToggleShortcuts: () => void;
  /** Hide the shortcuts panel if open; returns whether a panel was closed. */
  closeShortcutsIfOpen: () => boolean;
  onHideOverlay: () => void;
  onCycleTheme: (direction: number) => void;
  onNudge: (deltaMs: number) => void;
  onFontScale: (delta: number) => void;
  onToggleSeeThrough: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).tagName !== 'string') return false;
  const el = target as HTMLElement;
  if (el.isContentEditable) return true;
  const tag = el.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  try {
    if (el.closest?.('[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]')) return true;
  } catch {
    // ignore
  }
  return false;
}

/**
 * Global capture-phase keyboard controller. Ignores editable targets, modifier-held chords,
 * IME composition and already-handled events; prevents default for every key it consumes.
 */
export class KeyboardController {
  private readonly actions: KeyboardActions;
  private disposed = false;

  constructor(actions: KeyboardActions) {
    this.actions = actions;
    window.addEventListener('keydown', this.handleKeyDown, true);
  }

  private readonly handleKeyDown = (ev: KeyboardEvent): void => {
    if (this.disposed) return;
    if (ev.defaultPrevented || ev.isComposing) return;
    if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
    if (isEditableTarget(ev.target)) return;

    const key = ev.key;
    const lower = key.toLowerCase();

    if (key === 'Escape' || key === 'Esc') {
      ev.preventDefault();
      if (!this.actions.closeShortcutsIfOpen()) this.actions.onHideOverlay();
      return;
    }

    const isHelp = key === '?' || (key === '/' && ev.shiftKey) || lower === 'h';
    if (isHelp) {
      ev.preventDefault();
      this.actions.onToggleShortcuts();
      return;
    }

    if (!this.actions.lyricsActive()) return;

    if (lower === 't') {
      ev.preventDefault();
      this.actions.onCycleTheme(ev.shiftKey ? -1 : 1);
      return;
    }
    if (key === '[') {
      ev.preventDefault();
      this.actions.onNudge(-80);
      return;
    }
    if (key === ']') {
      ev.preventDefault();
      this.actions.onNudge(80);
      return;
    }
    if (key === '+' || key === '=') {
      ev.preventDefault();
      this.actions.onFontScale(0.1);
      return;
    }
    if (key === '-' || key === '_') {
      ev.preventDefault();
      this.actions.onFontScale(-0.1);
      return;
    }
    if (lower === 'b') {
      ev.preventDefault();
      this.actions.onToggleSeeThrough();
      return;
    }
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('keydown', this.handleKeyDown, true);
  }
}
