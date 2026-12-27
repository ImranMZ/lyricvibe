interface ShortcutRow {
  keys: string[];
  label: string;
  text: string;
}

const ROWS: ShortcutRow[] = [
  { keys: ['T'], label: 'Next theme', text: 'T' },
  { keys: ['Shift', 'T'], label: 'Previous theme', text: 'Shift + T' },
  { keys: ['['], label: 'Lyrics 80 ms earlier', text: '[' },
  { keys: [']'], label: 'Lyrics 80 ms later', text: ']' },
  { keys: ['+'], label: 'Larger lyrics', text: '+' },
  { keys: ['-'], label: 'Smaller lyrics', text: '-' },
  { keys: ['B'], label: 'Toggle see-through backdrop', text: 'B' },
  { keys: ['?'], label: 'Shortcuts panel (also H)', text: '? / H' },
  { keys: ['Esc'], label: 'Close panel, then hide overlay', text: 'Esc' },
  { keys: ['SYNC'], label: 'Reset sync offset for this song (HUD button)', text: 'SYNC' },
  { keys: ['Ctrl', 'Shift', 'L'], label: 'Toggle Kinetic Lyrics from anywhere', text: 'Ctrl+Shift+L' },
];

/** Modal shortcuts panel. Toggled from the HUD or `?`/`H`, auto-hides after 8 seconds. */
export class ShortcutsPanel {
  readonly layer: HTMLDivElement;
  private readonly closeBtn: HTMLButtonElement;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private open = false;
  private disposed = false;

  constructor() {
    this.layer = document.createElement('div');
    this.layer.className = 'lvx-shortcuts-layer';
    this.layer.setAttribute('aria-hidden', 'true');

    const backdrop = document.createElement('div');
    backdrop.className = 'lvx-shortcuts-backdrop';
    backdrop.dataset.shortcuts = 'close';

    const dialog = document.createElement('div');
    dialog.className = 'lvx-shortcuts';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'lvx-shortcuts-title');

    const head = document.createElement('div');
    head.className = 'lvx-shortcuts-head';
    const h2 = document.createElement('h2');
    h2.id = 'lvx-shortcuts-title';
    h2.textContent = 'Keyboard shortcuts';
    this.closeBtn = document.createElement('button');
    this.closeBtn.type = 'button';
    this.closeBtn.className = 'lvx-shortcuts-close';
    this.closeBtn.setAttribute('aria-label', 'Close shortcuts panel');
    this.closeBtn.textContent = '×';
    this.closeBtn.addEventListener('click', () => this.hide());
    head.append(h2, this.closeBtn);

    const list = document.createElement('dl');
    list.className = 'lvx-shortcut-list';
    for (const row of ROWS) {
      const wrap = document.createElement('div');
      wrap.className = 'lvx-shortcut-row';
      const dt = document.createElement('dt');
      row.keys.forEach((key, i) => {
        if (i > 0) dt.appendChild(document.createTextNode(row.text.includes('Ctrl') ? '+' : ' / '));
        const kbd = document.createElement('kbd');
        kbd.textContent = key;
        dt.appendChild(kbd);
      });
      const dd = document.createElement('dd');
      dd.textContent = row.label;
      wrap.append(dt, dd);
      list.appendChild(wrap);
    }

    const foot = document.createElement('p');
    foot.className = 'lvx-shortcuts-foot';
    foot.textContent =
      'Offsets are saved per song on this device. Nudge with [ and ] in 80 ms steps, or press SYNC in the HUD to reset.';

    dialog.append(head, list, foot);
    this.layer.append(backdrop, dialog);

    this.layer.addEventListener('click', (ev) => {
      const t = ev.target as HTMLElement | null;
      if (t?.dataset?.shortcuts === 'close') this.hide();
    });
  }

  get isOpen(): boolean {
    return this.open;
  }

  show(): void {
    if (this.disposed) return;
    this.open = true;
    this.layer.classList.add('is-open');
    this.layer.setAttribute('aria-hidden', 'false');
    this.resetTimer();
    try {
      this.closeBtn.focus({ preventScroll: true });
    } catch {
      // ignore
    }
  }

  hide(): void {
    if (!this.open) return;
    this.open = false;
    if (this.hideTimer !== null) clearTimeout(this.hideTimer);
    this.hideTimer = null;
    this.layer.classList.remove('is-open');
    this.layer.setAttribute('aria-hidden', 'true');
  }

  toggle(): void {
    if (this.open) this.hide();
    else this.show();
  }

  private resetTimer(): void {
    if (this.hideTimer !== null) clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null;
      if (!this.disposed) this.hide();
    }, 8000);
  }

  dispose(): void {
    this.disposed = true;
    if (this.hideTimer !== null) clearTimeout(this.hideTimer);
    this.hideTimer = null;
    this.open = false;
    this.layer.remove();
  }
}
