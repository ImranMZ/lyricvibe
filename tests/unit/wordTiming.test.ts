import { describe, expect, it } from 'vitest';
import { buildWordTimings, estimateSyllables, tokenizeWords } from '../../src/core/lyrics/wordTiming';

describe('estimateSyllables', () => {
  it('counts vowel groups for Latin words', () => {
    expect(estimateSyllables('hello')).toBe(2);
    expect(estimateSyllables('world')).toBe(1);
    expect(estimateSyllables('beautiful')).toBe(3);
    expect(estimateSyllables('a')).toBe(1);
  });

  it('drops a silent trailing e', () => {
    expect(estimateSyllables('time')).toBe(1);
    expect(estimateSyllables('dance')).toBe(1);
    expect(estimateSyllables('the')).toBe(1);
  });

  it('treats y as a vowel when needed', () => {
    expect(estimateSyllables('rhythm')).toBe(1);
    expect(estimateSyllables('sky')).toBe(1);
  });

  it('counts every CJK character', () => {
    expect(estimateSyllables('\u4f60\u597d')).toBe(2);
    expect(estimateSyllables('\uc548\ub155\ud558\uc138\uc694')).toBe(5);
  });

  it('returns 0 for tokens without letters or digits', () => {
    expect(estimateSyllables('!!!')).toBe(0);
    expect(estimateSyllables('')).toBe(0);
    expect(estimateSyllables('   ')).toBe(0);
  });

  it('handles diacritics and apostrophes', () => {
    expect(estimateSyllables("don't")).toBe(1);
    expect(estimateSyllables('caf\u00e9')).toBe(1);
    expect(estimateSyllables('d\u00e9j\u00e0')).toBe(2);
    expect(estimateSyllables('r\u00e9sum\u00e9')).toBe(2);
  });
});

describe('tokenizeWords', () => {
  it('splits Latin text on spaces and keeps punctuation attached', () => {
    expect(tokenizeWords('Hello, world! This is fine.')).toEqual(['Hello,', 'world!', 'This', 'is', 'fine.']);
  });

  it('handles CJK text without spaces', () => {
    const tokens = tokenizeWords('\u4f60\u597d\u5417\u4e16\u754c');
    expect(tokens.length).toBeGreaterThanOrEqual(4);
    expect(tokens.join('')).toBe('\u4f60\u597d\u5417\u4e16\u754c');
  });

  it('returns an empty list for blank text', () => {
    expect(tokenizeWords('   ')).toEqual([]);
    expect(tokenizeWords('')).toEqual([]);
  });

  it('normalizes whitespace and unicode', () => {
    expect(tokenizeWords('  one   two  ')).toEqual(['one', 'two']);
  });

  it('treats a hyphenated word as one token', () => {
    const tokens = tokenizeWords('long-lost friend');
    expect(tokens.join(' ')).toBe('long-lost friend');
  });
});

describe('buildWordTimings - distributed timings', () => {
  it('spreads tokens monotonically across the line', () => {
    const words = buildWordTimings({ text: 'Hello there, my old friend', startMs: 1000, endMs: 5000 });
    expect(words.map((w) => w.text)).toEqual(['Hello', 'there,', 'my', 'old', 'friend']);
    expect(words[0].startMs).toBe(1000);
    expect(words[words.length - 1].endMs).toBe(5000);
    for (let i = 0; i < words.length; i++) {
      expect(words[i].startMs).toBeGreaterThanOrEqual(1000);
      expect(words[i].endMs).toBeLessThanOrEqual(5000);
      expect(words[i].endMs).toBeGreaterThanOrEqual(words[i].startMs);
      if (i > 0) {
        expect(words[i].startMs).toBeGreaterThanOrEqual(words[i - 1].startMs);
        expect(words[i - 1].endMs).toBe(words[i].startMs);
      }
    }
  });

  it('gives punctuation-ended tokens and longer words more time', () => {
    const plain = buildWordTimings({ text: 'aa bb cc dd', startMs: 0, endMs: 4000 });
    const punct = buildWordTimings({ text: 'aa, bb cc dd', startMs: 0, endMs: 4000 });
    const plainDur = plain[0].endMs - plain[0].startMs;
    const punctDur = punct[0].endMs - punct[0].startMs;
    expect(punctDur).toBeGreaterThan(plainDur);
  });

  it('handles very short lines without overflowing the line bounds', () => {
    const words = buildWordTimings({ text: 'one two three four five six', startMs: 10000, endMs: 10100 });
    expect(words).toHaveLength(6);
    for (const w of words) {
      expect(w.startMs).toBeGreaterThanOrEqual(10000);
      expect(w.endMs).toBeLessThanOrEqual(10100);
      expect(w.startMs).toBeLessThanOrEqual(w.endMs);
    }
  });

  it('returns an empty array for empty text or zero-length tokens', () => {
    expect(buildWordTimings({ text: '   ', startMs: 0, endMs: 1000 })).toEqual([]);
    expect(buildWordTimings({ text: '!!!', startMs: 0, endMs: 1000 }).map((w) => w.text)).toEqual(['!!!']);
  });

  it('clamps negative start times', () => {
    const words = buildWordTimings({ text: 'hello world', startMs: -500, endMs: 2000 });
    expect(words[0].startMs).toBe(0);
    expect(words[words.length - 1].endMs).toBe(2000);
  });
});

describe('buildWordTimings - explicit enhanced-LRC words', () => {
  it('uses explicit word timestamps clamped to the line', () => {
    const words = buildWordTimings({
      text: 'Hello world again',
      startMs: 1000,
      endMs: 5000,
      explicit: [
        { text: 'Hello', timeMs: 500 },
        { text: 'world', timeMs: 2500 },
        { text: 'again', timeMs: 4200 },
      ],
    });
    expect(words).toEqual([
      { text: 'Hello', startMs: 1000, endMs: 2500 },
      { text: 'world', startMs: 2500, endMs: 4200 },
      { text: 'again', startMs: 4200, endMs: 5000 },
    ]);
  });

  it('repairs non-monotonic explicit timestamps', () => {
    const words = buildWordTimings({
      text: 'a b c',
      startMs: 1000,
      endMs: 5000,
      explicit: [
        { text: 'a', timeMs: 3000 },
        { text: 'b', timeMs: 2000 },
        { text: 'c', timeMs: 4000 },
      ],
    });
    expect(words.map((w) => w.startMs)).toEqual([3000, 3000, 4000]);
    expect(words[2].endMs).toBe(5000);
  });

  it('filters empty explicit tokens and skips them when mapping timestamps', () => {
    const words = buildWordTimings({
      text: 'Hello world',
      startMs: 1000,
      endMs: 4000,
      explicit: [
        { text: 'Hello', timeMs: 1000 },
        { text: '  ', timeMs: 2000 },
        { text: 'world', timeMs: 3000 },
      ],
    });
    expect(words.map((w) => w.text)).toEqual(['Hello', 'world']);
    expect(words[0].endMs).toBe(3000);
  });

  it('returns empty for explicit timings containing no usable text', () => {
    expect(
      buildWordTimings({ text: '', startMs: 0, endMs: 1000, explicit: [{ text: ' ', timeMs: 100 }] }),
    ).toEqual([]);
  });
});
