import { detectDir } from '../../core/lyrics/script';

/** Bottom-center next-line preview. Hidden for FLOW, when disabled, or when there is no next line. */
export class PreviewLine {
  private readonly el: HTMLElement;
  private lastText: string | null = null;
  private enabled = true;
  private flow = false;

  constructor(el: HTMLElement) {
    this.el = el;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.apply();
  }

  setFlowRenderer(flow: boolean): void {
    this.flow = flow;
    this.apply();
  }

  setText(text: string | null): void {
    const next = text && text.trim() ? text.trim() : null;
    if (next === this.lastText) {
      this.apply();
      return;
    }
    this.lastText = next;
    this.el.textContent = next ?? '';
    this.el.dir = next ? detectDir(next) : 'ltr';
    this.apply();
  }

  private apply(): void {
    this.el.hidden = !this.enabled || this.flow || !this.lastText;
  }

  dispose(): void {
    this.lastText = null;
    this.el.hidden = true;
    this.el.textContent = '';
    this.el.dir = 'ltr';
  }
}
