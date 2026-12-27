import type { LyricLine } from '../../core/lyrics/model';
import type { SyncSnapshot } from '../../core/sync/engine';
import type { ThemeDef } from '../themes/tokens';
import { fitText, invalidateFitCache } from './fit';
import { applyWordStates, fillLine, resetWordStates, type LineDom } from './wordSpans';
import type { RendererOptions } from './StageRenderer';

interface FlowSlot {
  el: HTMLDivElement;
  line: HTMLDivElement;
  wipeBar: HTMLSpanElement;
  pos: number;
  lineIndex: number;
  dom: LineDom | null;
}

const EMPTY_INDEX = -999;
const POSITIONS = [-3, -2, -1, 0, 1, 2, 3] as const;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function parseWeight(value: string | undefined, fallback: number): number {
  const n = parseInt(value ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
}

function parseLetterSpacingEm(value: string | undefined): number {
  if (!value) return 0;
  const m = /^(-?[\d.]+)em$/.exec(value.trim());
  return m ? parseFloat(m[1]) : 0;
}

function parseLineHeight(value: string | undefined, fallback: number): number {
  const n = parseFloat(value ?? '');
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Teleprompter FLOW renderer: seven fixed slots arranged on a vertical rail (positions -3..3).
 * Sequential line advances shift every slot one step (CSS transitions on transform/opacity);
 * seeks snap. Only the centered slot tracks word states / wipe for the current snapshot.
 */
export class FlowRenderer {
  readonly kind = 'flow' as const;
  private mount: HTMLElement;
  private root: HTMLDivElement;
  private slots: FlowSlot[] = [];
  private theme: ThemeDef;
  private reducedMotion: boolean;
  private fontScale: number;
  private centerIndex: number | null = null;
  private lastLines: LyricLine[] = [];
  private lastSnapshot: SyncSnapshot | null = null;
  private unlockRaf = 0;
  private disposed = false;

  constructor(opts: RendererOptions) {
    this.mount = opts.mount;
    this.theme = opts.theme;
    this.reducedMotion = opts.reducedMotion;
    this.fontScale = opts.fontScale;
    this.mount.replaceChildren();
    this.root = document.createElement('div');
    this.root.className = 'lvx-flow';
    for (const pos of POSITIONS) {
      const el = document.createElement('div');
      el.className = 'lvx-flow-slot';
      el.dataset.pos = String(pos);
      el.style.setProperty('--pos', String(pos));
      const line = document.createElement('div');
      line.className = 'lvx-flow-line';
      const wipeBar = document.createElement('span');
      wipeBar.className = 'lvx-wipe-bar';
      wipeBar.setAttribute('aria-hidden', 'true');
      line.appendChild(wipeBar);
      el.appendChild(line);
      this.root.appendChild(el);
      this.slots.push({ el, line, wipeBar, pos, lineIndex: EMPTY_INDEX, dom: null });
    }
    this.mount.appendChild(this.root);
  }

  private viewport(): { w: number; h: number } {
    const w = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1280;
    const h = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 720;
    return { w, h };
  }

  private setPos(slot: FlowSlot, pos: number): void {
    slot.pos = pos;
    slot.el.dataset.pos = String(pos);
    slot.el.style.setProperty('--pos', String(pos));
  }

  private slotByPos(pos: number): FlowSlot | undefined {
    return this.slots.find((s) => s.pos === pos);
  }

  private emptySlot(slot: FlowSlot): void {
    slot.lineIndex = EMPTY_INDEX;
    slot.dom = null;
    slot.line.replaceChildren(slot.wipeBar);
    slot.line.dir = 'ltr';
    slot.el.dir = 'ltr';
    slot.el.classList.remove('is-current');
  }

  private fitSlot(slot: FlowSlot, line: LyricLine): void {
    if (!slot.dom) return;
    const { w, h } = this.viewport();
    const compact = w < 760 || h < 540;
    const widthFactor = compact ? 0.9 : 0.84;
    const maxWidth = Math.max(180, Math.min(w * widthFactor, 1180) - 4);
    const maxHeight = Math.max(64, h * (compact ? 0.15 : 0.135));
    const tokens = this.theme.tokens;
    const family = tokens['--lvx-font'] ?? 'sans-serif';
    const familyRtl = tokens['--lvx-font-rtl'] ?? family;
    const mainWeight = parseWeight(tokens['--lvx-font-weight'], 700);
    const letterSpacingEm = parseLetterSpacingEm(tokens['--lvx-letter-spacing']);
    const lineHeightRtl = parseLineHeight(tokens['--lvx-line-height-rtl'], 1.9);
    let baseMax = clamp(w * (compact ? 0.058 : 0.06), 20, 52) * this.fontScale;
    if (line.role === 'punch') baseMax *= 1.05;

    for (const layer of slot.dom.layers) {
      if (!layer.text) {
        layer.el.style.display = 'none';
        continue;
      }
      layer.el.style.display = '';
      const rtl = layer.dir === 'rtl';
      const layerFamily = rtl ? familyRtl : family;
      let maxFont: number;
      let maxRows: number;
      let style;
      let lh = rtl ? lineHeightRtl : 1.14;
      if (layer.kind === 'main') {
        style = rtl
          ? { fontFamily: layerFamily, fontWeight: 700, textTransform: 'none', letterSpacingEm: 0 }
          : {
              fontFamily: layerFamily,
              fontWeight: mainWeight,
              textTransform: tokens['--lvx-text-transform'] ?? 'none',
              letterSpacingEm,
            };
        maxFont = baseMax;
        maxRows = compact ? 2 : 2;
      } else if (layer.kind === 'support') {
        style = rtl
          ? { fontFamily: layerFamily, fontWeight: 700, textTransform: 'none', letterSpacingEm: 0 }
          : { fontFamily: layerFamily, fontWeight: 500, textTransform: 'none', letterSpacingEm: -0.005 };
        maxFont = baseMax * 0.6;
        maxRows = 2;
        lh = rtl ? lineHeightRtl : 1.2;
      } else {
        style = rtl
          ? { fontFamily: layerFamily, fontWeight: 700, textTransform: 'none', letterSpacingEm: 0 }
          : { fontFamily: layerFamily, fontWeight: mainWeight, textTransform: 'uppercase', letterSpacingEm: 0.08 };
        maxFont = baseMax * 0.5;
        maxRows = 2;
        lh = rtl ? lineHeightRtl : 1.15;
      }
      const words = layer.words.map((span) => span.textContent ?? '');
      const fit = fitText({
        words,
        style,
        maxWidth,
        maxHeight: layer.kind === 'main' ? maxHeight : maxHeight * 0.5,
        maxFontPx: Math.max(12, Math.round(maxFont)),
        minFontPx: 14,
        maxRows,
        lineHeight: lh,
        gapEm: 0.22,
        cachePrefix: `flow|${this.theme.id}|${layer.kind}|${layer.dir}|${this.fontScale.toFixed(2)}|${w}x${h}`,
      });
      layer.el.style.fontSize = `${fit.fontSizePx}px`;
    }
  }

  private buildSlot(slot: FlowSlot, lineIndex: number, lines: LyricLine[], snapshot: SyncSnapshot): void {
    const line = lineIndex >= 0 && lineIndex < lines.length ? lines[lineIndex] : null;
    if (!line) {
      this.emptySlot(slot);
      return;
    }
    slot.lineIndex = lineIndex;
    slot.line.replaceChildren(slot.wipeBar);
    slot.dom = fillLine(slot.line, line);
    slot.el.dir = slot.dom.dir;
    // fillLine appends layers after the wipe bar; move the bar last so it paints on top.
    slot.line.appendChild(slot.wipeBar);
    this.fitSlot(slot, line);
    this.applySlotState(slot, snapshot, true);
  }

  private applySlotState(slot: FlowSlot, snapshot: SyncSnapshot, force = false): void {
    if (!slot.dom) return;
    if (slot.pos === 0) {
      applyWordStates(slot.dom, snapshot.wordStates);
      slot.el.style.setProperty('--lvx-wipe', clamp(snapshot.wipeProgress, 0, 1).toFixed(4));
      slot.el.classList.add('is-current');
    } else if (force || slot.pos !== 0) {
      resetWordStates(slot.dom, slot.pos < 0 ? 'done' : 'upcoming');
      slot.el.style.setProperty('--lvx-wipe', slot.pos < 0 ? '1' : '0');
      slot.el.classList.remove('is-current');
    }
  }

  private unlockAfterSnap(): void {
    if (this.unlockRaf) cancelAnimationFrame(this.unlockRaf);
    this.unlockRaf = requestAnimationFrame(() => {
      this.unlockRaf = 0;
      if (!this.disposed) this.root.classList.remove('is-snap');
    });
  }

  private snapTo(center: number, lines: LyricLine[], snapshot: SyncSnapshot): void {
    this.root.classList.add('is-snap');
    for (const slot of this.slots) {
      this.setPos(slot, slot.pos);
      const target = center + slot.pos;
      this.buildSlot(slot, target, lines, snapshot);
    }
    this.unlockAfterSnap();
  }

  private shiftForward(center: number, lines: LyricLine[], snapshot: SyncSnapshot): void {
    let freed: FlowSlot | null = null;
    for (const slot of this.slots) {
      const nextPos = slot.pos - 1;
      if (nextPos < -3) {
        freed = slot;
        this.setPos(slot, -4);
        this.emptySlot(slot);
        slot.pos = -4;
      } else {
        this.setPos(slot, nextPos);
      }
    }
    if (freed) {
      // Recycle the offscreen slot into the new +3 buffer position.
      if (this.slots.includes(freed)) {
        freed.pos = -4;
        this.setPos(freed, 3);
      }
    }
    for (const slot of this.slots) {
      if (slot.pos < -3 || slot.pos > 3) continue;
      const target = center + slot.pos;
      if (slot.lineIndex !== target) {
        this.buildSlot(slot, target, lines, snapshot);
      } else if (slot.pos !== 0) {
        // Positions changed: refresh non-current states once.
        this.applySlotState(slot, snapshot, true);
      }
    }
  }

  render(snapshot: SyncSnapshot, lines: LyricLine[], opts: { snap?: boolean } = {}): void {
    if (this.disposed) return;
    this.lastSnapshot = snapshot;
    this.lastLines = lines;
    const center = snapshot.lineIndex >= 0 && snapshot.lineIndex < lines.length ? snapshot.lineIndex : -1;
    const prevCenter = this.centerIndex;
    const sequential = prevCenter !== null && center === prevCenter + 1;
    const forceSnap = opts.snap === true || prevCenter === null || !sequential;

    if (forceSnap) {
      this.centerIndex = center;
      this.snapTo(center, lines, snapshot);
    } else {
      this.centerIndex = center;
      this.shiftForward(center, lines, snapshot);
    }
    const centerSlot = this.slotByPos(0);
    if (centerSlot) this.applySlotState(centerSlot, snapshot, false);
  }

  setTheme(theme: ThemeDef): void {
    if (this.theme === theme) return;
    this.theme = theme;
    this.refitAll();
  }

  setReducedMotion(v: boolean): void {
    this.reducedMotion = v;
  }

  setFontScale(scale: number): void {
    if (this.fontScale === scale) return;
    this.fontScale = scale;
    invalidateFitCache();
    this.refitAll();
  }

  resize(): void {
    invalidateFitCache();
    this.refitAll();
  }

  private refitAll(): void {
    if (!this.lastLines.length) return;
    for (const slot of this.slots) {
      if (slot.lineIndex >= 0 && slot.lineIndex < this.lastLines.length) {
        this.fitSlot(slot, this.lastLines[slot.lineIndex]);
      }
    }
  }

  clear(): void {
    for (const slot of this.slots) this.emptySlot(slot);
    this.centerIndex = null;
    this.lastLines = [];
    this.lastSnapshot = null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.unlockRaf) cancelAnimationFrame(this.unlockRaf);
    this.unlockRaf = 0;
    this.root.remove();
    this.slots = [];
    this.mount.replaceChildren();
  }
}
