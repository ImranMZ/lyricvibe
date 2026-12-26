/**
 * Canvas-based lyric fitting. Pure geometry: gives the largest font size for which a layer's word
 * tokens wrap inside `maxWidth` / `maxHeight` with at most `maxRows` rows. Results are cached per
 * theme/kind/tokens/viewport bucket so steady-state rendering never touches text metrics.
 */
export interface FitStyle {
  fontFamily: string;
  fontWeight: string | number;
  textTransform?: string;
  letterSpacingEm?: number;
}

export interface FitOptions {
  words: string[];
  style: FitStyle;
  /** Horizontal budget in CSS px. */
  maxWidth: number;
  /** Vertical budget in CSS px (optional). */
  maxHeight?: number;
  maxFontPx: number;
  minFontPx?: number;
  maxRows?: number;
  lineHeight?: number;
  /** Col gap between tokens in em. */
  gapEm?: number;
  /** Cache discriminator (theme id + layer kind + scale). */
  cachePrefix?: string;
}

export interface FitResult {
  fontSizePx: number;
  rows: number;
}

const cache = new Map<string, FitResult>();
const MAX_CACHE = 600;

function bucket(v: number): number {
  return Math.round(v / 24);
}

export function invalidateFitCache(): void {
  cache.clear();
}

export function fitCacheSize(): number {
  return cache.size;
}

let measureCtx: CanvasRenderingContext2D | null | undefined;

function getCtx(): CanvasRenderingContext2D | null {
  if (measureCtx !== undefined) return measureCtx;
  try {
    if (typeof document === 'undefined') {
      measureCtx = null;
      return null;
    }
    const canvas = document.createElement('canvas');
    measureCtx = canvas.getContext('2d');
  } catch {
    measureCtx = null;
  }
  return measureCtx ?? null;
}

const FALLBACK_WIDE = /[MW@#%&]/;
const FALLBACK_NARROW = /[ilI1.,'!:;|]/;

function fallbackCharWidth(ch: string): number {
  if (ch === ' ') return 0.28;
  if (/[\u1100-\u11FF\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/.test(ch)) return 1;
  if (FALLBACK_NARROW.test(ch)) return 0.3;
  if (FALLBACK_WIDE.test(ch)) return 0.9;
  if (/[A-Z]/.test(ch)) return 0.68;
  return 0.54;
}

function measure(text: string, sizePx: number, opts: FitOptions, forceFallback = false): number {
  const spacing = (opts.style.letterSpacingEm ?? 0) * sizePx * Array.from(text).length;
  if (!forceFallback) {
    const ctx = getCtx();
    if (ctx) {
      try {
        ctx.font = `${opts.style.fontWeight} ${sizePx}px ${opts.style.fontFamily}`;
        return ctx.measureText(text).width + spacing;
      } catch {
        // fall through
      }
    }
  }
  let w = 0;
  for (const ch of text) w += fallbackCharWidth(ch) * sizePx;
  return w + spacing;
}

function displayWords(words: string[], style: FitStyle): string[] {
  if (style.textTransform === 'uppercase') return words.map((w) => w.toUpperCase());
  if (style.textTransform === 'lowercase') return words.map((w) => w.toLowerCase());
  if (style.textTransform === 'capitalize') return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1));
  return words;
}

function wrapCount(words: string[], sizePx: number, maxWidth: number, gapEm: number, opts: FitOptions): number {
  if (words.length === 0) return 0;
  const gap = gapEm * sizePx;
  let rows = 1;
  let cur = 0;
  for (const word of words) {
    const w = measure(word, sizePx, opts);
    if (cur === 0) {
      if (w <= maxWidth) cur = w;
      else return Infinity; // a single token wider than the budget: shrink further
    } else if (cur + gap + w <= maxWidth) {
      cur += gap + w;
    } else {
      rows++;
      if (w <= maxWidth) cur = w;
      else return Infinity;
    }
  }
  return rows;
}

export function computeFit(opts: FitOptions): FitResult {
  const words = displayWords(
    opts.words.filter((w) => w.length > 0),
    opts.style,
  );
  if (opts.words.length === 0 || opts.maxWidth <= 0 || opts.maxFontPx <= 0) {
    return { fontSizePx: Math.max(8, opts.minFontPx ?? 12), rows: 0 };
  }
  const minFont = Math.min(opts.maxFontPx, opts.minFontPx ?? 12);
  const maxRows = opts.maxRows ?? 4;
  const lineHeight = opts.lineHeight ?? 1.14;
  const gapEm = opts.gapEm ?? 0.24;

  const fits = (size: number): { ok: boolean; rows: number } => {
    const rows = wrapCount(words, size, opts.maxWidth, gapEm, opts);
    if (!Number.isFinite(rows) || rows > maxRows) return { ok: false, rows: 0 };
    if (opts.maxHeight !== undefined && rows * size * lineHeight > opts.maxHeight) return { ok: false, rows };
    return { ok: true, rows };
  };

  let lo = Math.max(8, Math.floor(minFont));
  let hi = Math.max(lo, Math.round(opts.maxFontPx));
  // If even the minimum font cannot fit, keep the minimum font and report a single row.
  let best: FitResult = { fontSizePx: lo, rows: 1 };
  const top = fits(hi);
  if (top.ok) return { fontSizePx: hi, rows: top.rows };
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const res = fits(mid);
    if (res.ok) {
      best = { fontSizePx: mid, rows: res.rows };
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

/** Cached fit. Cache key covers the visible geometry inputs. */
export function fitText(opts: FitOptions): FitResult {
  const words = opts.words;
  if (words.length === 0) return { fontSizePx: Math.max(8, opts.minFontPx ?? 12), rows: 0 };
  const key = [
    opts.cachePrefix ?? '',
    opts.maxWidth.toFixed(0),
    opts.maxHeight !== undefined ? opts.maxHeight.toFixed(0) : '-',
    opts.maxFontPx,
    opts.minFontPx ?? 12,
    opts.maxRows ?? 4,
    opts.lineHeight ?? 1.14,
    opts.gapEm ?? 0.24,
    opts.style.fontFamily,
    opts.style.fontWeight,
    opts.style.textTransform ?? '',
    opts.style.letterSpacingEm ?? 0,
    words.join('\u0001'),
  ].join('|');
  const hit = cache.get(key);
  if (hit) return hit;
  const res = computeFit(opts);
  if (cache.size >= MAX_CACHE) {
    // Simple bounded cache: drop the oldest insertion.
    const first = cache.keys().next().value;
    if (first !== undefined) cache.delete(first);
  }
  cache.set(key, res);
  return res;
}

export function viewportBucket(widthPx: number, heightPx: number): string {
  return `${bucket(widthPx)}x${bucket(heightPx)}`;
}
