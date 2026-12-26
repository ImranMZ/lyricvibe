/** Thin bottom progress bar: writes only `transform: scaleX(...)` and visibility. */
export class ProgressBar {
  private readonly el: HTMLElement;
  private readonly fill: HTMLElement;
  private visible = false;
  private last = -1;

  constructor(el: HTMLElement, fill: HTMLElement) {
    this.el = el;
    this.fill = fill;
  }

  setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    this.el.hidden = !visible;
  }

  setProgress(progress: number): void {
    const p = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
    if (Math.abs(p - this.last) < 0.0005) return;
    this.last = p;
    this.fill.style.transform = `scaleX(${p.toFixed(4)})`;
  }

  dispose(): void {
    this.last = -1;
  }
}
