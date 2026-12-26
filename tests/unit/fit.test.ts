import { beforeEach, describe, expect, it } from 'vitest';
import {
  computeFit,
  fitCacheSize,
  fitText,
  invalidateFitCache,
  viewportBucket,
  type FitOptions,
} from '../../src/overlay/render/fit';

const STYLE = { fontFamily: 'DM Sans', fontWeight: 700 };

function opts(overrides: Partial<FitOptions> = {}): FitOptions {
  return {
    words: ['Hello', 'world'],
    style: STYLE,
    maxWidth: 1000,
    maxHeight: 400,
    maxFontPx: 48,
    minFontPx: 12,
    ...overrides,
  };
}

beforeEach(() => {
  invalidateFitCache();
});

describe('computeFit', () => {
  it('returns an empty layout for empty words or non-positive budgets', () => {
    expect(computeFit(opts({ words: [], minFontPx: 16 }))).toEqual({ fontSizePx: 16, rows: 0 });
    expect(computeFit(opts({ words: [], minFontPx: undefined }))).toEqual({ fontSizePx: 12, rows: 0 });
    expect(computeFit(opts({ words: [], minFontPx: 5 }))).toEqual({ fontSizePx: 8, rows: 0 });
    expect(computeFit(opts({ maxWidth: 0 }))).toEqual({ fontSizePx: 12, rows: 0 });
    expect(computeFit(opts({ maxFontPx: 0 }))).toEqual({ fontSizePx: 12, rows: 0 });
  });

  it('uses the maximum font when the text fits on one row', () => {
    expect(computeFit(opts())).toEqual({ fontSizePx: 48, rows: 1 });
  });

  it('shrinks the font until every word fits inside the width budget', () => {
    // Narrow width forces words to wrap; the widest word sets the upper bound (~40px).
    expect(computeFit(opts({ maxWidth: 100, maxHeight: undefined, minFontPx: 8 }))).toEqual({
      fontSizePx: 40,
      rows: 2,
    });
  });

  it('shrinks further when the height budget cannot fit two rows', () => {
    expect(computeFit(opts({ maxWidth: 100, maxHeight: 80, minFontPx: 8 }))).toEqual({
      fontSizePx: 35,
      rows: 2,
    });
  });

  it('enforces the row budget', () => {
    const words = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
    expect(
      computeFit(
        opts({
          words,
          maxWidth: 300,
          maxHeight: undefined,
          maxFontPx: 48,
          minFontPx: 8,
          maxRows: 1,
        }),
      ),
    ).toEqual({ fontSizePx: 16, rows: 1 });
  });

  it('falls back to the minimum font and one row when nothing fits', () => {
    expect(
      computeFit(opts({ words: ['Hello', 'world'], maxWidth: 10, maxHeight: undefined, minFontPx: 8 })),
    ).toEqual({ fontSizePx: 8, rows: 1 });
  });

  it('applies textTransform before measuring (uppercase is wider)', () => {
    const narrow = { maxWidth: 200, maxHeight: undefined, maxFontPx: 48, minFontPx: 8, maxRows: 1 };
    expect(computeFit(opts(narrow))).toEqual({ fontSizePx: 39, rows: 1 });
    expect(
      computeFit(opts({ ...narrow, style: { ...STYLE, textTransform: 'uppercase' } })),
    ).toEqual({ fontSizePx: 27, rows: 1 });
  });

  it('accounts for letter spacing in measurements', () => {
    const withSpacing = computeFit(
      opts({
        maxWidth: 200,
        maxHeight: undefined,
        maxFontPx: 48,
        minFontPx: 8,
        maxRows: 1,
        style: { ...STYLE, letterSpacingEm: 0.1 },
      }),
    );
    const withoutSpacing = computeFit(
      opts({ maxWidth: 200, maxHeight: undefined, maxFontPx: 48, minFontPx: 8, maxRows: 1 }),
    );
    expect(withSpacing.fontSizePx).toBeLessThan(withoutSpacing.fontSizePx);
    expect(withSpacing.rows).toBe(1);
  });

  it('filters empty tokens and handles single-word lines', () => {
    expect(computeFit(opts({ words: ['', 'Hello', '', 'world'] }))).toEqual({ fontSizePx: 48, rows: 1 });
    expect(computeFit(opts({ words: ['Supercalifragilistic'], maxWidth: 100, maxHeight: undefined, minFontPx: 8 }))).toEqual({
      fontSizePx: 10,
      rows: 1,
    });
    expect(computeFit(opts({ words: ['Supercalifragilistic'], maxWidth: 100, maxHeight: undefined }))).toEqual({
      fontSizePx: 12,
      rows: 1,
    });
  });
});

describe('fitText cache', () => {
  it('returns the identical cached result for equal options', () => {
    const a = fitText(opts({ cachePrefix: 'samay:main' }));
    expect(a).toEqual({ fontSizePx: 48, rows: 1 });
    expect(fitCacheSize()).toBe(1);
    const b = fitText(opts({ cachePrefix: 'samay:main' }));
    expect(b).toBe(a);
    expect(fitCacheSize()).toBe(1);
  });

  it('keys the cache on geometry, style, prefix and words', () => {
    const base = opts({ cachePrefix: 'samay:main' });
    const a = fitText(base);
    const otherPrefix = fitText({ ...base, cachePrefix: 'flow:main' });
    const otherWidth = fitText({ ...base, maxWidth: 1020 });
    const otherHeight = fitText({ ...base, maxHeight: 380 });
    const otherFont = fitText({ ...base, maxFontPx: 40 });
    const otherMin = fitText({ ...base, minFontPx: 14 });
    const otherRows = fitText({ ...base, maxRows: 2 });
    const otherLineHeight = fitText({ ...base, lineHeight: 1.3 });
    const otherGap = fitText({ ...base, gapEm: 0.5 });
    const otherFamily = fitText({ ...base, style: { ...STYLE, fontFamily: 'Syne' } });
    const otherWeight = fitText({ ...base, style: { ...STYLE, fontWeight: 800 } });
    const otherTransform = fitText({ ...base, style: { ...STYLE, textTransform: 'uppercase' } });
    const otherSpacing = fitText({ ...base, style: { ...STYLE, letterSpacingEm: 0.05 } });
    const otherWords = fitText({ ...base, words: ['Hello', 'there'] });
    for (const different of [
      otherPrefix,
      otherWidth,
      otherHeight,
      otherFont,
      otherMin,
      otherRows,
      otherLineHeight,
      otherGap,
      otherFamily,
      otherWeight,
      otherTransform,
      otherSpacing,
      otherWords,
    ]) {
      expect(different).not.toBe(a);
    }
    expect(fitCacheSize()).toBe(14);
  });

  it('does not cache empty word inputs', () => {
    const res = fitText(opts({ words: [] }));
    expect(res).toEqual({ fontSizePx: 12, rows: 0 });
    expect(fitCacheSize()).toBe(0);
  });

  it('invalidateFitCache clears results while returning equal values on recompute', () => {
    const a = fitText(opts());
    invalidateFitCache();
    expect(fitCacheSize()).toBe(0);
    const b = fitText(opts());
    expect(b).toEqual(a);
    expect(b).not.toBe(a);
    expect(fitCacheSize()).toBe(1);
  });

  it('bounds the cache to 600 entries', () => {
    for (let i = 0; i < 605; i++) {
      fitText(opts({ words: [`word${i}`], cachePrefix: 'bound' }));
    }
    expect(fitCacheSize()).toBe(600);
  });
});

describe('viewportBucket', () => {
  it('rounds viewport dimensions to 24px buckets', () => {
    expect(viewportBucket(1000, 800)).toBe('42x33');
    expect(viewportBucket(480, 270)).toBe('20x11');
    expect(viewportBucket(0, 0)).toBe('0x0');
    expect(viewportBucket(1919, 1079)).toBe('80x45');
  });
});
