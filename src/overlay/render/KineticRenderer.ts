import type { LyricLine } from '../../core/lyrics/model';
import { detectDir } from '../../core/lyrics/script';
import type { SyncSnapshot } from '../../core/sync/engine';
import type { ThemeDef } from '../themes/tokens';
import { animateSafe, entranceFrames, exitFrames } from '../themes/motion';
import { fitText, invalidateFitCache, type FitStyle } from './fit';
import { applyWordStates, fillLine, type LineDom } from './wordSpans';
import type { RendererOptions } from './StageRenderer';

interface KineticMoment {
  el: HTMLDivElement;
  inner: HTMLDivElement;
  wipeBar: HTMLSpanElement;
  lineDom: LineDom | null;
  lineIndex: number;
  exiting: boolean;
  enterAnim: Animation | null;
  exitAnim: Animation | null;
  wordAnims: Animation[];
  activeWordIndex: number;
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
const BLOB_COUNT = 3;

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
 * Kinetic renderer: Wallpaper-Engine-style lyric animation on top of the shared line/layer/word
 * DOM. Each line is a pooled `.lvx-moment.is-active` node appended directly to the mount (so DOM
 * observers and layout classes behave like the stage renderer); a `.lvx-kinetic` wrapper behind
 * them holds slow-drifting ambient glow blobs (compositor-only transform/opacity).
 *
 * Motion model:
 *  - Line entrance: rise + fade on `.lvx-moment-inner` (WAAPI, skipped on snap / reduced motion).
 *  - Each word springs in at its own timestamp (when the snapshot flips it to `is-active`), the
 *    active word renders with a gradient that sweeps with `snapshot.wordProgress`, and done words
 *    settle to the theme foreground.
 *  - Line exit: rise-out fade, then the node returns to the pool.
 *  - Seeks and late entries snap straight to the final static state (inline opacity 1 / transform
 *    none, no word animation), matching the stage renderer's snapshot contract.
 */
export class KineticRenderer {
  readonly kind = 'kinetic' as const;
  private mount: HTMLElement;
  private root: HTMLDivElement;
  private theme: ThemeDef;
  private reducedMotion: boolean;
  private fontScale: number;
  private pool: KineticMoment[] = [];
  private live: KineticMoment[] = [];
  private active: KineticMoment | null = null;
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
    this.root = document.createElement('div');
    this.root.className = 'lvx-kinetic';
    this.root.setAttribute('aria-hidden', 'true');
    const ambient = document.createElement('div');
    ambient.className = 'lvx-kinetic-ambient';
    for (let i = 1; i <= BLOB_COUNT; i++) {
      const blob = document.createElement('span');
      blob.className = `lvx-blob lvx-blob-${i}`;
      ambient.appendChild(blob);
    }
    this.root.appendChild(ambient);
    this.mount.appendChild(this.root);
  }

  private viewport(): { w: number; h: number } {
    const w = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1280;
    const h = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 720;
    return { w, h };
  }

  private createMoment(): KineticMoment {
    const el = document.createElement('div');
    el.className = 'lvx-moment lvx-kinetic-moment';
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
      activeWordIndex: -1,
    };
  }

  private cancelAnimations(node: KineticMoment): void {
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

  private recycle(node: KineticMoment): void {
    this.cancelAnimations(node);
    node.el.remove();
    node.lineDom = null;
    node.lineIndex = -1;
    node.activeWordIndex = -1;
    if (this.pool.length < 4) this.pool.push(node);
  }

  private detach(node: KineticMoment): void {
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
      finish();
    }
  }

  private fitMoment(node: KineticMoment, line: LyricLine): void {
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
    const lineHeight = parseLineHeight(tokens['--lvx-line-height'], 1.1);
    const lineHeightRtl = parseLineHeight(tokens['--lvx-line-height-rtl'], 1.9);
    const baseMax = clamp(w * 0.084, 32, 108) * this.fontScale;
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
        cachePrefix: `kinetic|${this.theme.id}|${layer.kind}|${layer.dir}|${this.fontScale.toFixed(2)}|${w}x${h}`,
      });
      layer.el.style.fontSize = `${fit.fontSizePx}px`;
    }
    node.inner.style.setProperty('--lvx-wipe', '0');
  }

  private refitLive(): void {
    if (!this.lastLines.length) return;
    for (const node of this.live) {
      const line = this.lastLines[node.lineIndex];
      if (line) this.fitMoment(node, line);
    }
  }

  /** Spring the given word in (WAAPI). The end state mirrors the CSS `.is-active` style. */
  private popWord(node: KineticMoment, index: number): void {
    if (!node.lineDom || this.reducedMotion) return;
    const span = node.lineDom.words[index];
    if (!span) return;
    const anim = animateSafe(
      span,
      [
        { opacity: 0.25, transform: 'translateY(0.42em) scale(.55)' },
        { opacity: 1, transform: 'translateY(-0.03em) scale(1.08)' },
      ],
      {
        duration: Math.max(260, this.theme.motion.wordMs * 3),
        easing: 'cubic-bezier(.2,1.55,.35,1)',
        fill: 'none',
      },
    );
    if (!anim) return;
    node.wordAnims.push(anim);
    const prune = (): void => {
      const i = node.wordAnims.indexOf(anim);
      if (i >= 0) node.wordAnims.splice(i, 1);
    };
    try {
      anim.addEventListener('finish', prune);
      anim.addEventListener('cancel', prune);
    } catch {
      // ignore
    }
  }

  /** Apply word states + progress to a moment; optionally spring words that just became active. */
  private syncWords(node: KineticMoment, snapshot: SyncSnapshot, silent: boolean): void {
    if (!node.lineDom) return;
    const prev = node.lineDom.latestWordState.slice();
    applyWordStates(node.lineDom, snapshot.wordStates);
    let newlyActive = -1;
    for (let i = 0; i < snapshot.wordStates.length; i++) {
      if (snapshot.wordStates[i] === 'active' && prev[i] !== 'active') newlyActive = i;
    }
    if (!silent && newlyActive >= 0) this.popWord(node, newlyActive);
    node.activeWordIndex = snapshot.wordIndex;
    node.el.style.setProperty('--lvx-word-progress', clamp(snapshot.wordProgress, 0, 1).toFixed(3));
    node.el.style.setProperty('--lvx-wipe', clamp(snapshot.wipeProgress, 0, 1).toFixed(4));
  }

  private enterLine(
    line: LyricLine,
    index: number,
    snapshot: SyncSnapshot,
    opts: { snap: boolean; elapsedMs: number },
  ): void {
    const node = this.pool.pop() ?? this.createMoment();
    node.lineIndex = index;
    node.exiting = false;
    node.lineDom = null;
    const layout = VALID_LAYOUTS.has(line.layoutHint) ? line.layoutHint : 'center';
    node.el.className = `lvx-moment lvx-kinetic-moment lvx-layout-${layout} is-active`;
    node.el.dir = detectDir(line.text);
    node.el.setAttribute('data-line', String(index));
    node.el.setAttribute('data-karaoke', this.theme.motion.karaoke);
    node.el.style.setProperty('--lvx-word-progress', '0');
    node.el.style.setProperty('--lvx-wipe', '0');
    node.inner.style.opacity = '';
    node.inner.style.transform = '';
    node.lineDom = fillLine(node.inner, line);
    this.fitMoment(node, line);
    // Apply the current word states without animating words that are already past.
    this.syncWords(node, snapshot, true);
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

    // First word of a freshly-entered line springs in immediately; later words pop as they activate.
    if (!reduced && snapshot.wordIndex >= 0 && snapshot.wordStates[snapshot.wordIndex] === 'active') {
      this.popWord(node, snapshot.wordIndex);
    }
  }

  private applySnapshotToActive(snapshot: SyncSnapshot): void {
    const node = this.active;
    if (!node || !node.lineDom) return;
    this.syncWords(node, snapshot, false);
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
      const lateFirst = prevIdx < 0 && (targetIdx > 0 || elapsedMs > 120);
      const lateSequential = sequential && elapsedMs > 700;
      const snap = snapRequested || (prevIdx >= 0 && !sequential) || lateFirst || lateSequential;
      if (snap) {
        this.clearInstant();
      } else if (this.active) {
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
    this.root.remove();
    this.mount.replaceChildren();
  }
}
