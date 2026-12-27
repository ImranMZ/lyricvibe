export interface HudCallbacks {
  onNudge: (deltaMs: number) => void;
  onResetSync: () => void;
  onCycleTheme: () => void;
  onToggleHelp: () => void;
  onClose: () => void;
}

export type HudStatusKind = 'info' | 'warning' | 'error' | 'synced';

/** Top-center HUD pill: brand, status, nudge buttons, sync reset, theme, help and close. */
export class Hud {
  readonly el: HTMLDivElement;
  private readonly statusEl: HTMLSpanElement;
  private readonly themeBtn: HTMLButtonElement;
  private readonly callbacks: HudCallbacks;
  private autoHideMs: number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly onPointerMove: () => void;
  private disposed = false;

  constructor(opts: { callbacks: HudCallbacks; autoHideMs: number }) {
    this.callbacks = opts.callbacks;
    this.autoHideMs = opts.autoHideMs;
    this.el = document.createElement('div');
    this.el.className = 'lvx-hud';
    this.el.setAttribute('role', 'toolbar');
    this.el.setAttribute('aria-label', 'Kinetic Lyrics controls');

    const inner = document.createElement('div');
    inner.className = 'lvx-hud-inner';

    const brand = document.createElement('span');
    brand.className = 'lvx-brand';
    const dot = document.createElement('span');
    dot.className = 'lvx-brand-dot';
    dot.setAttribute('aria-hidden', 'true');
    brand.append(dot, document.createTextNode('Kinetic Lyrics'));

    this.statusEl = document.createElement('span');
    this.statusEl.className = 'lvx-status';
    this.statusEl.setAttribute('data-kind', 'info');
    this.statusEl.setAttribute('aria-live', 'polite');
    this.statusEl.textContent = 'Starting…';

    const actions = document.createElement('div');
    actions.className = 'lvx-hud-actions';

    actions.appendChild(
      this.makeButton('earlier', '<-', 'Lyrics earlier by 80 milliseconds ( [ )', 'lvx-btn lvx-btn-nudge'),
    );
    actions.appendChild(
      this.makeButton('later', '->', 'Lyrics later by 80 milliseconds ( ] )', 'lvx-btn lvx-btn-nudge'),
    );
    actions.appendChild(this.makeButton('sync', 'SYNC', 'Reset sync offset for this song', 'lvx-btn'));
    this.themeBtn = this.makeButton('theme', 'Samay', 'Change theme ( T / Shift+T )', 'lvx-btn lvx-btn-theme');
    actions.appendChild(this.themeBtn);
    actions.appendChild(this.makeButton('help', '?', 'Keyboard shortcuts ( ? or H )', 'lvx-btn'));
    actions.appendChild(this.makeButton('close', '×', 'Hide Kinetic Lyrics', 'lvx-btn lvx-btn-close'));

    inner.append(brand, this.statusEl, actions);
    this.el.appendChild(inner);

    this.el.addEventListener('click', this.handleClick);
    this.onPointerMove = () => this.reveal();
    try {
      window.addEventListener('pointermove', this.onPointerMove, { passive: true });
    } catch {
      // non-DOM test environment
    }
    this.resetTimer();
  }

  private makeButton(action: string, label: string, ariaLabel: string, className: string): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.dataset.action = action;
    btn.textContent = label;
    btn.setAttribute('aria-label', ariaLabel);
    btn.title = ariaLabel;
    return btn;
  }

  private readonly handleClick = (ev: Event): void => {
    const target = ev.target as Element | null;
    const btn = target?.closest?.('[data-action]') as HTMLElement | null;
    if (!btn) return;
    ev.preventDefault();
    ev.stopPropagation();
    const action = btn.dataset.action;
    switch (action) {
      case 'earlier':
        this.callbacks.onNudge(-80);
        break;
      case 'later':
        this.callbacks.onNudge(80);
        break;
      case 'sync':
        this.callbacks.onResetSync();
        break;
      case 'theme':
        this.callbacks.onCycleTheme();
        break;
      case 'help':
        this.callbacks.onToggleHelp();
        break;
      case 'close':
        this.callbacks.onClose();
        break;
      default:
        break;
    }
  };

  private resetTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    if (this.autoHideMs <= 0) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.disposed) this.el.classList.add('is-dim');
    }, this.autoHideMs);
  }

  /** Reveal HUD at full opacity and restart the auto-dim countdown. */
  reveal(): void {
    if (this.disposed) return;
    this.el.classList.remove('is-dim');
    this.resetTimer();
  }

  setStatus(text: string, kind: HudStatusKind = 'info'): void {
    if (this.disposed) return;
    if (this.statusEl.textContent !== text) this.statusEl.textContent = text;
    this.statusEl.setAttribute('data-kind', kind);
    this.el.setAttribute('data-status', kind);
    this.reveal();
  }

  setThemeLabel(label: string): void {
    if (this.disposed) return;
    if (this.themeBtn.textContent !== label) this.themeBtn.textContent = label;
  }

  setAutoHideMs(ms: number): void {
    this.autoHideMs = ms;
    if (this.autoHideMs <= 0) {
      if (this.timer !== null) clearTimeout(this.timer);
      this.timer = null;
      this.el.classList.remove('is-dim');
    } else {
      this.resetTimer();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.el.removeEventListener('click', this.handleClick);
    try {
      window.removeEventListener('pointermove', this.onPointerMove);
    } catch {
      // ignore
    }
    this.el.remove();
  }
}
