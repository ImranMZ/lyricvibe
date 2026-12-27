import { describe, expect, it } from 'vitest';
import { effectiveOffsetMs } from '../../src/core/sync/lead';

describe('effectiveOffsetMs', () => {
  it('adds the global default offset and the per-track user offset', () => {
    expect(effectiveOffsetMs(0, 0)).toBe(0);
    expect(effectiveOffsetMs(80, 0)).toBe(80);
    expect(effectiveOffsetMs(0, -160)).toBe(-160);
    expect(effectiveOffsetMs(80, -80)).toBe(0);
    expect(effectiveOffsetMs(-120, 240)).toBe(120);
  });

  it('defaults to an exact zero offset with no hidden lead', () => {
    expect(effectiveOffsetMs(0, 0)).toBe(0);
  });

  it('treats non-finite inputs as zero', () => {
    expect(effectiveOffsetMs(Number.NaN, 80)).toBe(80);
    expect(effectiveOffsetMs(120, Number.NaN)).toBe(120);
    expect(effectiveOffsetMs(Number.POSITIVE_INFINITY, -80)).toBe(-80);
    expect(effectiveOffsetMs(Number.NaN, Number.NaN)).toBe(0);
  });
});
