export type ErrorCardKind = 'not-found' | 'api' | 'detect' | 'generic';

export interface ErrorCardShowOptions {
  kind: ErrorCardKind;
  text: string;
  canRetry: boolean;
  retryAfterMs?: number;
  onRetry?: () => void;
}

const TITLES: Record<ErrorCardKind, string> = {
  'not-found': 'No lyrics found',
  api: 'Lyrics service unavailable',
  detect: 'Still listening',
  generic: 'Something went wrong',
};

/** Centered error/status card rendered in `.lvx-errors` with an optional TRY AGAIN action. */
export class ErrorCard {
  private readonly container: HTMLElement;
  private readonly el: HTMLDivElement;
  private readonly badge: HTMLDivElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly textEl: HTMLParagraphElement;
  private readonly hintEl: HTMLParagraphElement;
  private readonly retryBtn: HTMLButtonElement;
  private retryHandler: (() => void) | null = null;
  private retryAfterMs = 0;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private visible = false;

  constructor(container: HTMLElement) {
    this.container = container;
    this.el = document.createElement('div');
    this.el.className = 'lvx-error-card';
    this.el.hidden = true;

    this.badge = document.createElement('div');
    this.badge.className = 'lvx-error-badge';
    this.badge.setAttribute('aria-hidden', 'true');
    this.badge.textContent = '!';

    this.titleEl = document.createElement('h2');
    this.titleEl.className = 'lvx-error-title';

    this.textEl = document.createElement('p');
    this.textEl.className = 'lvx-error-text';

    this.hintEl = document.createElement('p');
    this.hintEl.className = 'lvx-error-hint';
    this.hintEl.hidden = true;

    this.retryBtn = document.createElement('button');
    this.retryBtn.type = 'button';
    this.retryBtn.className = 'lvx-error-btn';
    this.retryBtn.textContent = 'TRY AGAIN';
    this.retryBtn.hidden = true;
    this.retryBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.retryHandler?.();
    });

    this.el.append(this.badge, this.titleEl, this.textEl, this.hintEl, this.retryBtn);
    this.container.replaceChildren(this.el);
  }

  get isVisible(): boolean {
    return this.visible;
  }

  show(opts: ErrorCardShowOptions): void {
    this.visible = true;
    this.el.hidden = false;
    this.el.setAttribute('data-kind', opts.kind);
    this.badge.textContent = opts.kind === 'not-found' ? '?' : '!';
    this.titleEl.textContent = TITLES[opts.kind] ?? TITLES.generic;
    this.textEl.textContent = opts.text;
    this.retryHandler = opts.onRetry ?? null;
    this.retryBtn.hidden = !opts.canRetry || !opts.onRetry;
    this.retryAfterMs = opts.retryAfterMs ?? 0;
    this.stopCountdown();
    if (opts.canRetry && opts.retryAfterMs && opts.retryAfterMs > 0) {
      this.hintEl.hidden = false;
      this.updateHint();
      this.countdownTimer = setInterval(() => {
        this.retryAfterMs = Math.max(0, this.retryAfterMs - 1000);
        this.updateHint();
        if (this.retryAfterMs <= 0) this.stopCountdown();
      }, 1000);
    } else if (opts.kind === 'not-found') {
      this.hintEl.hidden = false;
      this.hintEl.textContent = 'Kinetic Lyrics stays active and will automatically pick up the next song.';
    } else {
      this.hintEl.hidden = true;
      this.hintEl.textContent = '';
    }
  }

  private updateHint(): void {
    const sec = Math.max(1, Math.ceil(this.retryAfterMs / 1000));
    this.hintEl.textContent = `Retrying automatically in ${sec}s. You can also try again now.`;
  }

  private stopCountdown(): void {
    if (this.countdownTimer !== null) clearInterval(this.countdownTimer);
    this.countdownTimer = null;
  }

  hide(): void {
    if (!this.visible && this.el.hidden) return;
    this.visible = false;
    this.stopCountdown();
    this.el.hidden = true;
    this.retryHandler = null;
  }

  dispose(): void {
    this.stopCountdown();
    this.el.remove();
  }
}
