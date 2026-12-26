import { describe, expect, it } from 'vitest';
import { computeLeadMs, effectiveOffsetMs } from '../../src/core/sync/lead';
import type { LyricLine } from '../../src/core/lyrics/model';

function line(startMs: number, wordCount = 4): LyricLine {
  return {
    index: 0,
    startMs,
    endMs: startMs + 2000,
    clearAtMs: startMs + 1800,
    text: 'placeholder line text here',
    words: Array.from({ length: wordCount }, (_, i) => ({
      text: `w${i}`,
      startMs: startMs + i * 100,
      endMs: startMs + (i + 1) * 100,
    })),
    hasExplicitWordTiming: false,
    role: 'main',
    layoutHint: 'center',
    layers: [{ kind: 'main', wordStart: 0, wordEnd: wordCount }],
    source: 'line',
  };
}

describe('computeLeadMs', () => {
  it('uses the default -80 ms lead for fewer than two lines', () => {
    expect(computeLeadMs([])).toBe(-80);
    expect(computeLeadMs([line(0)])).toBe(-80);
    expect(computeLeadMs([line(0)], -20)).toBe(-100);
  });

  it('clamps single-line results to [-400, 100]', () => {
    expect(computeLeadMs([], -1000)).toBe(-400);
    expect(computeLeadMs([], 500)).toBe(100);
  });

  it('stays within bounds for regular lines', () => {
    const lines = [line(0), line(3000), line(6000), line(9000)];
    const lead = computeLeadMs(lines);
    expect(lead).toBeGreaterThanOrEqual(-400);
    expect(lead).toBeLessThanOrEqual(0);
    // median gap 3000 -> gapLead capped at -180, density 4 words -> -24
    expect(lead).toBe(-204);
  });

  it('caps the gap component at 180 ms for long gaps', () => {
    const lines = [line(0), line(30_000), line(60_000)];
    // gapLead -180, density 4 words -24
    expect(computeLeadMs(lines)).toBe(-204);
  });

  it('caps the density component at 60 ms for wordy lines', () => {
    const lines = [line(1000, 20), line(3000, 20), line(5000, 20)];
    // median gap 2000 -> gapLead -180, density capped at -60
    expect(computeLeadMs(lines)).toBe(-240);
  });

  it('ignores non-positive gaps and falls back when none remain', () => {
    expect(computeLeadMs([line(0), line(0), line(0)])).toBe(-80);
    expect(computeLeadMs([line(0), line(0)], -10)).toBe(-90);
  });

  it('adds the theme bias and clamps to 100 at the upper bound', () => {
    const lines = [line(0), line(1000), line(2000)];
    // median gap 1000 -> -100, density 4 words -> -24, theme bias +50
    expect(computeLeadMs(lines, 50)).toBe(-74);
  });

  it('clamps extreme theme biases', () => {
    const lines = [line(0), line(1000), line(2000)];
    expect(computeLeadMs(lines, 5000)).toBe(100);
    expect(computeLeadMs(lines, -5000)).toBe(-400);
  });
});

describe('effectiveOffsetMs', () => {
  it('adds lead and user offset', () => {
    expect(effectiveOffsetMs(-120, 0)).toBe(-120);
    expect(effectiveOffsetMs(-120, 80)).toBe(-40);
    expect(effectiveOffsetMs(-120, -240)).toBe(-360);
  });
});
