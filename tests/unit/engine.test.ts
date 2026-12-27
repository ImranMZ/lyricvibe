import { describe, expect, it } from 'vitest';
import { buildSnapshot, findLineIndex } from '../../src/core/sync/engine';
import type { LyricLine } from '../../src/core/lyrics/model';

/** Line starting at `start` lasting `span` ms with 4 evenly spaced words. */
function makeLine(index: number, start: number, span = 4000): LyricLine {
  const step = span / 4;
  const words = Array.from({ length: 4 }, (_, i) => ({
    text: `w${i}`,
    startMs: start + i * step,
    endMs: start + (i + 1) * step,
  }));
  return {
    index,
    startMs: start,
    endMs: start + span,
    clearAtMs: start + Math.round(span * 0.92),
    text: 'w0 w1 w2 w3',
    words,
    hasExplicitWordTiming: false,
    role: 'main',
    layoutHint: 'center',
    layers: [{ kind: 'main', wordStart: 0, wordEnd: 4 }],
    source: 'line',
  };
}

const lines: LyricLine[] = [makeLine(0, 2000, 4000), makeLine(1, 6000, 4000), makeLine(2, 12_000, 4000)];

describe('findLineIndex', () => {
  it('returns -1 for empty lines or times before the first start', () => {
    expect(findLineIndex([], 5000)).toBe(-1);
    expect(findLineIndex(lines, 1999)).toBe(-1);
  });

  it('returns the last line whose start is at or before the time', () => {
    expect(findLineIndex(lines, 2000)).toBe(0);
    expect(findLineIndex(lines, 5999)).toBe(0);
    expect(findLineIndex(lines, 6000)).toBe(1);
    expect(findLineIndex(lines, 11_999)).toBe(1);
    expect(findLineIndex(lines, 12_000)).toBe(2);
    expect(findLineIndex(lines, 999_999)).toBe(2);
  });
});

describe('buildSnapshot - before first line', () => {
  it('produces an empty snapshot', () => {
    const snap = buildSnapshot(lines, 1000, { offsetMs: 0, durationMs: 20_000, playing: true });
    expect(snap).toMatchObject({
      trackTimeMs: 1000,
      lyricTimeMs: 1000,
      lineIndex: -1,
      lineVisible: false,
      lineProgress: 0,
      wordIndex: -1,
      wordStates: [],
      wordProgress: 0,
      wipeProgress: 0,
      durationMs: 20_000,
      playing: true,
      positionMs: 1000,
    });
  });

  it('applies the offset to lyric time and defaults optional fields', () => {
    // offset -1000 moves lyric time forward: 1500 - (-1000) = 2500 -> line 0
    const snap = buildSnapshot(lines, 1500, { offsetMs: -1000 });
    expect(snap.lyricTimeMs).toBe(2500);
    expect(snap.lineIndex).toBe(0);
    expect(snap.durationMs).toBe(0);
    expect(snap.playing).toBe(false);
  });
});

describe('buildSnapshot - line timing', () => {
  it('marks the line visible from its start until clearAtMs', () => {
    const atStart = buildSnapshot(lines, 2000, { offsetMs: 0 });
    expect(atStart.lineIndex).toBe(0);
    expect(atStart.lineVisible).toBe(true);
    expect(atStart.lineProgress).toBe(0);

    const mid = buildSnapshot(lines, 4000, { offsetMs: 0 });
    expect(mid.lineProgress).toBeCloseTo(0.5, 5);

    const clear = lines[0].clearAtMs; // 2000 + 0.92*4000 = 5680
    expect(buildSnapshot(lines, clear - 1, { offsetMs: 0 }).lineVisible).toBe(true);
    const hidden = buildSnapshot(lines, clear, { offsetMs: 0 });
    expect(hidden.lineVisible).toBe(false);
    expect(hidden.lineIndex).toBe(0);
    expect(hidden.wipeProgress).toBe(1);
  });

  it('reports per-word states and word index across the line', () => {
    // words at [2000,3000) [3000,4000) [4000,5000) [5000,6000)
    const before = buildSnapshot(lines, 1900, { offsetMs: 0 });
    expect(before.wordStates).toEqual([]);

    const w0 = buildSnapshot(lines, 2000, { offsetMs: 0 });
    expect(w0.wordStates).toEqual(['active', 'upcoming', 'upcoming', 'upcoming']);
    expect(w0.wordIndex).toBe(0);
    expect(w0.wipeProgress).toBe(0);
    expect(w0.wordProgress).toBe(0);

    const w1mid = buildSnapshot(lines, 3500, { offsetMs: 0 });
    expect(w1mid.wordStates).toEqual(['done', 'active', 'upcoming', 'upcoming']);
    expect(w1mid.wordIndex).toBe(1);
    expect(w1mid.wordProgress).toBeCloseTo(0.5, 5);
    expect(w1mid.wipeProgress).toBeCloseTo((1 + 0.5) / 4, 5);

    const last = buildSnapshot(lines, 5599, { offsetMs: 0 });
    expect(last.wordStates).toEqual(['done', 'done', 'done', 'active']);
    expect(last.wordIndex).toBe(3);
    expect(last.wipeProgress).toBeCloseTo((3 + 0.599) / 4, 5);
  });

  it('reports wordProgress as progress through the active word only', () => {
    // words at [2000,3000) [3000,4000) [4000,5000) [5000,6000)
    expect(buildSnapshot(lines, 2250, { offsetMs: 0 }).wordProgress).toBeCloseTo(0.25, 5);
    expect(buildSnapshot(lines, 2999, { offsetMs: 0 }).wordProgress).toBeCloseTo(0.999, 3);
    // Exactly on a boundary the next word is active at progress 0.
    expect(buildSnapshot(lines, 3000, { offsetMs: 0 }).wordProgress).toBe(0);
    const lastWord = buildSnapshot(lines, 5650, { offsetMs: 0 });
    expect(lastWord.wordStates).toEqual(['done', 'done', 'done', 'active']);
    expect(lastWord.wordProgress).toBeCloseTo(0.65, 5);
    // A line whose final word already finished has no active word -> progress 0.
    const finished: LyricLine = { ...makeLine(0, 1000), clearAtMs: 5900 };
    const afterWords = buildSnapshot([finished], 5050, { offsetMs: 0 });
    expect(afterWords.lineVisible).toBe(true);
    expect(afterWords.wordStates).toEqual(['done', 'done', 'done', 'done']);
    expect(afterWords.wordIndex).toBe(3);
    expect(afterWords.wordProgress).toBe(0);
    // A line with no words has no active word.
    const noWords: LyricLine = { ...makeLine(0, 1000), words: [], clearAtMs: 5000, endMs: 5000 };
    expect(buildSnapshot([noWords], 2000, { offsetMs: 0 }).wordProgress).toBe(0);
  });

  it('reports wordProgress 0 (not NaN) for zero-length words and lines starting with them', () => {
    // A zero-length word at the line start is immediately done; the next word is upcoming.
    const zero: LyricLine = {
      ...makeLine(0, 1000),
      words: [
        { text: 'a', startMs: 1000, endMs: 1000 },
        { text: 'b', startMs: 2000, endMs: 3000 },
      ],
      clearAtMs: 3100,
    };
    const snap = buildSnapshot([zero], 1000, { offsetMs: 0 });
    expect(snap.wordStates).toEqual(['done', 'upcoming']);
    expect(snap.wordIndex).toBe(0);
    expect(snap.wordProgress).toBe(0);

    // A zero-length word at the end of a line is done on its boundary and never yields NaN.
    const tailZero: LyricLine = {
      ...makeLine(0, 1000),
      words: [
        { text: 'a', startMs: 1000, endMs: 1500 },
        { text: 'b', startMs: 2000, endMs: 2000 },
      ],
      clearAtMs: 2600,
    };
    const atBoundary = buildSnapshot([tailZero], 2000, { offsetMs: 0 });
    expect(atBoundary.wordStates).toEqual(['done', 'done']);
    expect(atBoundary.wordIndex).toBe(1);
    expect(atBoundary.wordProgress).toBe(0);
    expect(atBoundary.wipeProgress).toBeGreaterThan(0);
  });

  it('marks all words done and progress 1 at line end', () => {
    const snap = buildSnapshot(lines, 6000, { offsetMs: 0 });
    // at 6000 line index becomes 1
    expect(snap.lineIndex).toBe(1);
    expect(snap.wordStates).toEqual(['active', 'upcoming', 'upcoming', 'upcoming']);

    const beforeClear = buildSnapshot(lines, lines[0].clearAtMs - 1, { offsetMs: 0 });
    expect(beforeClear.wipeProgress).toBeLessThan(1);
    expect(beforeClear.wipeProgress).toBeGreaterThan(0.9);
    const afterClear = buildSnapshot(lines, lines[0].clearAtMs, { offsetMs: 0 });
    expect(afterClear.wipeProgress).toBe(1);

    const gap = buildSnapshot(lines, 10_500, { offsetMs: 0 });
    expect(gap.lineIndex).toBe(1);
    expect(gap.lineVisible).toBe(false);
    expect(gap.wordStates).toEqual(['done', 'done', 'done', 'done']);
    expect(gap.wipeProgress).toBe(1);
    expect(gap.lineProgress).toBe(1);
  });

  it('clamps line progress to [0,1]', () => {
    expect(buildSnapshot(lines, 2000, { offsetMs: 0 }).lineProgress).toBe(0);
    expect(buildSnapshot(lines, 5900, { offsetMs: 0 }).lineProgress).toBeLessThanOrEqual(1);
    expect(buildSnapshot(lines, 5900, { offsetMs: 0 }).lineProgress).toBeGreaterThan(0.9);
  });

  it('keeps wipe within [0,1] when the offset shifts time backwards before the start', () => {
    // positive offset delays lyrics
    const snap = buildSnapshot(lines, 1900, { offsetMs: 500 });
    expect(snap.lyricTimeMs).toBe(1400);
    expect(snap.lineIndex).toBe(-1);
  });
});

describe('buildSnapshot - degenerate lines', () => {
  it('handles lines without words', () => {
    const noWords: LyricLine = { ...makeLine(0, 1000), words: [], clearAtMs: 5000, endMs: 5000 };
    const snap = buildSnapshot([noWords], 2000, { offsetMs: 0 });
    expect(snap.lineIndex).toBe(0);
    expect(snap.wordIndex).toBe(-1);
    expect(snap.wordStates).toEqual([]);
    expect(snap.wipeProgress).toBe(0);
    expect(snap.lineVisible).toBe(true);
  });
});
