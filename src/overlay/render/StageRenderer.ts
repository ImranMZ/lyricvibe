import type { LyricLine } from '../../core/lyrics/model';
import { detectDir } from '../../core/lyrics/script';
import type { SyncSnapshot } from '../../core/sync/engine';
import type { ThemeDef } from '../themes/tokens';
import { animateSafe, entranceFrames, exitFrames } from '../themes/motion';
import { fitText, invalidateFitCache, type FitStyle } from './fit';
import { applyWordStates, fillLine, type LineDom } from './wordSpans';

export interface RendererOptions {
  /** Usually the `.lvx-stage` element. */
  mount: HTMLElement;
  theme: ThemeDef;
  reducedMotion: boolean;
  fontScale: number;
}

interface MomentNode {
  el: HTMLDivElement;
  inner: HTMLDivElement;
  wipeBar: HTMLSpanElement;
  lineDom: LineDom | null;
  lineIndex: number;
  exiting: boolean;
  enterAnim: Animation | null;
  exitAnim: Animation | null;
  wordAnims: Animation[];
}

const VALID_LAYOUTS = new Set(['center', 'lower', 'upper-left', 'lower-right', 'stack', 'corner', 'right']);

const LAYOUT_FACTORS: Record<string, { width: number; maxHeight: number; mainRows: number }> = {
  center: { width: 0.82, maxHeight: 0.44, mainRows: 3 },
  lower: { width: 0.84, maxHeight: 0.36, mainRows: 3 },
  'upper-left': { width: 0.68, maxHeight: 0.4, mainRows: 4 },
  'lower-right': { width: 0.68, maxHeight: 0.36, mainRows: 4 },
  stack: { width: 0.62, maxHeight: 0.5, mainRows: 4 },
  corner: { width: 0.58, maxHeight: 0.36, mainRows: 3 },
  right: { width: 0.64, maxHeight: 0.46, mainRows: 4 },
};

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

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Stage renderer: a small pool of "moment" nodes positioned by deterministic layout classes,
 * filled with layer -> word spans, fitted once per line, then updated per frame only by toggling
 * word classes and writing the karaoke custom property.
 */
export class StageRenderer {
  readonly kind = 'stage' as const;
  private mount: HTMLElement;
  private theme: ThemeDef;
  private reducedMotion: boolean;
  private fontScale: number;
  private pool: MomentNode[] = [];
  private live: MomentNode[] = [];
  private active: MomentNode | null = null;
  private lastLineIndex = -1;
  private lastSnapshot: SyncSnapshot | null = null;
  private lastLines: LyricLine[] = [];
  private disposed = false;

  constructor(opts: RendererOptions) {
    this.mount = opts.mount;
    this.theme = opts.theme;
    this.reducedMotion = opts.reducedMotion;
    this.fontScale = opts.fontScale;
    this.mount.replaceChildren();
  }

  private viewport(): { w: number; h: number } {
    const w = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1280;
    const h = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 720;
    return { w, h };
  }

  private createNode(): MomentNode {
    const el = document.createElement('div');
    el.className = 'lvx-moment';
    const inner = document.createElement('div');
    inner.className = 'lvx-moment-inner';
    const wipeBar = document.createElement('span');
    wipeBar.className = 'lvx-wipe-bar';
    wipeBar.setAttribute('aria-hidden', 'true');
    el.append(inner, wipeBar);
    return {
      el,
      inner,
      wipeBar,
      lineDom: null,
      lineIndex: -1,
      exiting: false,
      enterAnim: null,
      exitAnim: null,
      wordAnims: [],
    };
  }

  private cancelAnimations(node: MomentNode): void {
    try {
      node.enterAnim?.cancel();
      node.exitAnim?.cancel();
      for (const a of node.wordAnims) a.cancel();
    } catch {
      // ignore
    }
    node.enterAnim = null;
    node.exitAnim = null;
    node.wordAnims = [];
  }

  private recycle(node: MomentNode): void {
    this.cancelAnimations(node);
    node.el.remove();
    if (this.pool.length < 4) this.pool.push(node);
  }

  private detach(node: MomentNode): void {
    const i = this.live.indexOf(node);
    if (i >= 0) this.live.splice(i, 1);
    this.recycle(node);
  }

  private clearInstant(): void {
    for (const node of [...this.live]) {
      node.exiting = true;
      this.detach(node);
    }
    this.active = null;
    this.live = [];
  }

  private exitActive(natural: boolean): void {
    const node = this.active;
    if (!node) return;
    this.active = null;
    node.exiting = true;
    node.el.classList.remove('is-active');
    if (!natural) {
      this.detach(node);
      return;
    }
    for (const a of node.wordAnims) {
      try {
        a.cancel();
      } catch {
        // ignore
      }
    }
    const duration = this.reducedMotion ? 120 : this.theme.motion.exitMs;
    const anim = animateSafe(node.inner, exitFrames(this.theme.motion.enter, this.reducedMotion), {
      duration,
      easing: 'ease',
      fill: 'both',
    });
    node.exitAnim = anim;
    if (!anim) {
      this.detach(node);
      return;
    }
    const finish = (): void => {
      if (this.disposed) return;
      if (this.live.includes(node)) this.detach(node);
    };
    try {
      anim.addEventListener('finish', finish);
      anim.addEventListener('cancel', () => {
        if (!this.disposed && this.live.includes(node) && node.exiting) finish();
      });
    } catch {
      // fall back to immediate removal
      finish();
    }
  }

  private fitNode(node: MomentNode, line: LyricLine): void {
    if (!node.lineDom) return;
    const { w, h } = this.viewport();
    const layout = VALID_LAYOUTS.has(line.layoutHint) ? line.layoutHint : 'center';
    const spec = LAYOUT_FACTORS[layout] ?? LAYOUT_FACTORS.center;
    const maxWidth = Math.max(160, w * spec.width - 4);
    const maxHeight = Math.max(120, h * spec.maxHeight);
    node.inner.style.maxWidth = `${Math.round(maxWidth)}px`;

    const tokens = this.theme.tokens;
    const family = tokens['--lvx-font'] ?? 'sans-serif';
    const familyRtl = tokens['--lvx-font-rtl'] ?? family;
    const mainWeight = parseWeight(tokens['--lvx-font-weight'], 700);
    const textTransform = tokens['--lvx-text-transform'] ?? 'none';
    const letterSpacingEm = parseLetterSpacingEm(tokens['--lvx-letter-spacing']);
    const lineHeight = parseLineHeight(tokens['--lvx-line-height'], 1.14);
    const lineHeightRtl = parseLineHeight(tokens['--lvx-line-height-rtl'], 1.9);
    const baseMax = clamp(w * 0.086, 34, 112) * this.fontScale * (this.theme.id === 'hype' ? 1.12 : 1);
    const compact = w < 760 || h < 520;

    for (const layer of node.lineDom.layers) {
      if (!layer.text) {
        layer.el.style.display = 'none';
        continue;
      }
      layer.el.style.display = '';
      const rtl = layer.dir === 'rtl';
      const layerFamily = rtl ? familyRtl : family;
      let style: FitStyle;
      let maxFont: number;
      let maxRows: number;
      let lh = rtl ? lineHeightRtl : lineHeight;
      if (layer.kind === 'main') {
        style = rtl
          ? { fontFamily: layerFamily, fontWeight: 700, textTransform: 'none', letterSpacingEm: 0 }
          : { fontFamily: layerFamily, fontWeight: mainWeight, textTransform, letterSpacingEm };
        maxFont = baseMax * (line.role === 'punch' ? 1.08 : 1);
        maxRows = compact ? Math.min(3, spec.mainRows) : spec.mainRows;
      } else if (layer.kind === 'support') {
        style = rtl
          ? { fontFamily: layerFamily, fontWeight: 700, textTransform: 'none', letterSpacingEm: 0 }
          : { fontFamily: layerFamily, fontWeight: 600, textTransform: 'none', letterSpacingEm: -0.005 };
        maxFont = baseMax * 0.56;
        maxRows = 3;
        lh = rtl ? lineHeightRtl : 1.16;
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
        maxHeight: layer.kind === 'main' ? maxHeight : maxHeight * 0.55,
        maxFontPx: Math.max(12, Math.round(maxFont)),
        minFontPx: layer.kind === 'main' ? 16 : 11,
        maxRows,
        lineHeight: lh,
        gapEm: 0.24,
        cachePrefix: `${this.theme.id}|${layer.kind}|${layer.dir}|${this.fontScale.toFixed(2)}|${w}x${h}`,
      });
      layer.el.style.fontSize = `${fit.fontSizePx}px`;
    }
    node.inner.style.setProperty('--lvx-wipe', '0');
  }

  private refitLive(): void {
    if (!this.lastLines.length) return;
    for (const node of this.live) {
      const line = this.lastLines[node.lineIndex];
      if (line) this.fitNode(node, line);
    }
  }

  private enterLine(
    line: LyricLine,
    index: number,
    snapshot: SyncSnapshot,
    opts: { snap: boolean; elapsedMs: number },
  ): void {
    const node = this.pool.pop() ?? this.createNode();
    node.lineIndex = index;
    node.exiting = false;
    const layout = VALID_LAYOUTS.has(line.layoutHint) ? line.layoutHint : 'center';
    node.el.className = `lvx-moment lvx-layout-${layout} is-active`;
    node.el.dir = detectDir(line.text);
    node.el.setAttribute('data-line', String(index));
    node.el.setAttribute('data-karaoke', this.theme.motion.karaoke);
    node.el.style.setProperty('--lvx-wipe', '0');
    node.inner.style.opacity = '';
    node.inner.style.transform = '';
    node.lineDom = fillLine(node.inner, line);
    this.fitNode(node, line);
    applyWordStates(node.lineDom, snapshot.wordStates);
    node.el.style.setProperty('--lvx-wipe', clamp(snapshot.wipeProgress, 0, 1).toFixed(4));
    this.mount.appendChild(node.el);
    this.live.push(node);
    this.active = node;

    if (opts.snap) {
      node.inner.style.opacity = '1';
      node.inner.style.transform = 'none';
      return;
    }

    const motion = this.theme.motion;
    const reduced = this.reducedMotion;
    const duration = reduced ? 120 : motion.enterMs;
    const anim = animateSafe(node.inner, entranceFrames(motion.enter, reduced), {
      duration,
      easing: reduced ? 'linear' : motion.ease,
      fill: 'both',
    });
    if (anim) {
      node.enterAnim = anim;
      anim.addEventListener('finish', () => {
        if (node.enterAnim === anim) {
          node.enterAnim = null;
          try {
            anim.cancel();
          } catch {
            // ignore
          }
        }
      });
    }

    // Per-word stagger for early words, derived from actual word timing. Words beyond ~650 ms
    // stay covered by the line entrance and animate as they activate via CSS state transitions.
    if (!reduced && node.lineDom) {
      const wordOffsetLimit = 650;
      for (let i = 0; i < line.words.length; i++) {
        const span = node.lineDom.words[i];
        if (!span) continue;
        const w = line.words[i];
        const offsetFromStart = w.startMs - line.startMs;
        if (offsetFromStart > wordOffsetLimit) continue;
        const delay = Math.max(0, offsetFromStart - opts.elapsedMs);
        if (offsetFromStart <= 0 && opts.elapsedMs > 80) continue;
        const wa = animateSafe(
          span,
          [
            { opacity: 0, transform: 'translateY(0.35em) scale(.96)' },
            { opacity: 1, transform: 'translateY(0) scale(1)' },
          ],
          {
            duration: motion.wordMs + 80,
            delay,
            easing: motion.ease,
            fill: 'backwards',
          },
        );
        if (wa) node.wordAnims.push(wa);
      }
    }
  }

  private applySnapshotToActive(snapshot: SyncSnapshot): void {
    const node = this.active;
    if (!node || !node.lineDom) return;
    applyWordStates(node.lineDom, snapshot.wordStates);
    node.el.style.setProperty('--lvx-wipe', clamp(snapshot.wipeProgress, 0, 1).toFixed(4));
  }

  render(snapshot: SyncSnapshot, lines: LyricLine[], opts: { snap?: boolean } = {}): void {
    if (this.disposed) return;
    this.lastSnapshot = snapshot;
    this.lastLines = lines;
    const targetIdx = snapshot.lineIndex;
    const hasLine = targetIdx >= 0 && targetIdx < lines.length;

    if (!hasLine) {
      if (this.live.length > 0) this.clearInstant();
      this.lastLineIndex = -1;
      return;
    }

    const line = lines[targetIdx];
    const snapRequested = opts.snap === true;

    if (targetIdx !== this.lastLineIndex) {
      const prevIdx = this.lastLineIndex;
      const sequential = prevIdx >= 0 && targetIdx === prevIdx + 1;
      const elapsedMs = Math.max(0, snapshot.lyricTimeMs - line.startMs);
      // First line entered well after its timestamp (overlay switched on mid-song), a non-sequential
      // jump, or a sequential line that is already well underway: show the final state immediately.
      const lateFirst = prevIdx < 0 && (targetIdx > 0 || elapsedMs > 120);
      const lateSequential = sequential && elapsedMs > 700;
      const snap = snapRequested || (prevIdx >= 0 && !sequential) || lateFirst || lateSequential;
      if (snap) {
        this.clearInstant();
      } else if (this.active) {
        // Short previous line still visible: exit it naturally alongside the new entrance.
        this.exitActive(true);
      }
      this.lastLineIndex = targetIdx;
      if (snapshot.lineVisible) {
        this.enterLine(line, targetIdx, snapshot, { snap, elapsedMs });
      }
      return;
    }

    if (snapshot.lineVisible) {
      if (!this.active) {
        // Returned to the same line (e.g. after a small seek) without a fresh index change.
        const elapsedMs = Math.max(0, snapshot.lyricTimeMs - line.startMs);
        this.enterLine(line, targetIdx, snapshot, { snap: true, elapsedMs });
      } else {
        this.applySnapshotToActive(snapshot);
      }
    } else if (this.active) {
      this.exitActive(true);
    }
  }

  setTheme(theme: ThemeDef): void {
    if (this.theme === theme) return;
    this.theme = theme;
    if (this.lastLines.length > 0) this.refitLive();
    this.active?.el.setAttribute('data-karaoke', theme.motion.karaoke);
  }

  setReducedMotion(v: boolean): void {
    this.reducedMotion = v;
  }

  setFontScale(scale: number): void {
    if (this.fontScale === scale) return;
    this.fontScale = scale;
    invalidateFitCache();
    this.refitLive();
  }

  /** Recompute fits after viewport changes or late font loading. */
  resize(): void {
    invalidateFitCache();
    this.refitLive();
  }

  clear(): void {
    this.clearInstant();
    this.lastLineIndex = -1;
    this.lastSnapshot = null;
    this.lastLines = [];
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearInstant();
    this.pool = [];
    this.mount.replaceChildren();
  }
}
