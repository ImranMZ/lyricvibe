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
  it('spreads tokens monotonically across the natural singing length, not the whole gap', () => {
    const words = buildWordTimings({ text: 'Hello there, my old friend', startMs: 1000, endMs: 5000 });
    expect(words.map((w) => w.text)).toEqual(['Hello', 'there,', 'my', 'old', 'friend']);
    expect(words[0].startMs).toBe(1000);
    // Estimated singing: Hello(760) + there(530, silent trailing e) + my(530) + old(530) +
    // friend(530) = 2880 ms.
    expect(words[words.length - 1].endMs).toBe(1000 + 760 + 530 + 530 + 530 + 530);
    expect(words[words.length - 1].endMs).toBeLessThan(5000);
    for (let i = 0; i < words.length; i++) {
      expect(words[i].startMs).toBeGreaterThanOrEqual(1000);
      expect(words[i].endMs).toBeLessThanOrEqual(5000);
      expect(words[i].endMs).toBeGreaterThan(words[i].startMs);
      if (i > 0) {
        expect(words[i].startMs).toBeGreaterThan(words[i - 1].startMs);
        expect(words[i - 1].endMs).toBe(words[i].startMs);
      }
    }
  });

  it('does not stretch words across long instrumental gaps between lines', () => {
    // 20 s gap: a 4-word line still sings for roughly its natural ~2.1 s, leaving the rest silent.
    const words = buildWordTimings({ text: 'aa bb cc dd', startMs: 0, endMs: 20_000 });
    const sung = words[words.length - 1].endMs - words[0].startMs;
    // Each 1-syllable word is 300 + 230 = 530 ms.
    expect(sung).toBe(4 * 530);
    expect(words[words.length - 1].endMs).toBe(sung);
    for (const w of words) expect(w.endMs).toBeLessThanOrEqual(20_000);
  });

  it('compresses into the available time when the next line starts early', () => {
    const words = buildWordTimings({ text: 'beautiful wonderful morning sunshine', startMs: 0, endMs: 800 });
    expect(words).toHaveLength(4);
    expect(words[0].startMs).toBe(0);
    expect(words[words.length - 1].endMs).toBe(800);
    for (let i = 1; i < words.length; i++) {
      expect(words[i].startMs).toBeGreaterThanOrEqual(words[i - 1].startMs);
      expect(words[i - 1].endMs).toBe(words[i].startMs);
    }
  });

  it('gives longer, multi-syllable words more time', () => {
    const plain = buildWordTimings({ text: 'aa bb cc dd', startMs: 0, endMs: 4000 });
    const longer = buildWordTimings({ text: 'beautiful bb cc dd', startMs: 0, endMs: 4000 });
    const plainDur = plain[0].endMs - plain[0].startMs;
    const longDur = longer[0].endMs - longer[0].startMs;
    expect(longDur).toBeGreaterThan(plainDur);
    expect(longDur).toBe(300 + 3 * 230);
  });

  it('handles a zero-length line without NaN or out-of-range timings', () => {
    const words = buildWordTimings({ text: 'one two', startMs: 500, endMs: 500 });
    expect(words).toHaveLength(2);
    expect(words[0].startMs).toBe(500);
    expect(words[words.length - 1].endMs).toBe(500);
    for (const w of words) {
      expect(Number.isFinite(w.startMs)).toBe(true);
      expect(Number.isFinite(w.endMs)).toBe(true);
    }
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
    // hello(760) + world(530) = 1290 ms natural singing, well inside the 2000 ms gap.
    expect(words[words.length - 1].endMs).toBe(1290);
    expect(words[words.length - 1].endMs).toBeLessThanOrEqual(2000);
  });
});

describe('estimateSyllables - Arabic script', () => {
  it('counts each written Arabic/Urdu letter once and ignores diacritics and tatweel', () => {
    // Urdu "دل" (heart) = 2 letters
    expect(estimateSyllables('\u062F\u0644')).toBe(2);
    // Urdu "محبت" (love) = 4 letters
    expect(estimateSyllables('\u0645\u062D\u0628\u062A')).toBe(4);
    // With harakat and tatweel the count is unchanged.
    expect(estimateSyllables('\u0645\u064E\u062D\u064E\u0628\u064E\u0651\u062A')).toBe(4);
    expect(estimateSyllables('\u0645\u0640\u062D\u0628\u062A')).toBe(4);
    // Arabic "سلام" = 4 letters
    expect(estimateSyllables('\u0633\u0644\u0627\u0645')).toBe(4);
  });
});

describe('buildWordTimings - YRC durationMs', () => {
  it('uses the supplied word duration for the final word and preserves intra-line pauses', () => {
    const words = buildWordTimings({
      text: 'Hello world again',
      startMs: 1000,
      endMs: 8000,
      explicit: [
        { text: 'Hello', timeMs: 1000, durationMs: 400 },
        { text: 'world', timeMs: 2000, durationMs: 500 },
        { text: 'again', timeMs: 5000, durationMs: 700 },
      ],
    });
    expect(words).toEqual([
      { text: 'Hello', startMs: 1000, endMs: 1400 },
      { text: 'world', startMs: 2000, endMs: 2500 },
      { text: 'again', startMs: 5000, endMs: 5700 },
    ]);
  });

  it('never lets an explicit duration overlap the next word or exceed the line end', () => {
    const words = buildWordTimings({
      text: 'a b c',
      startMs: 1000,
      endMs: 3000,
      explicit: [
        { text: 'a', timeMs: 1000, durationMs: 1500 },
        { text: 'b', timeMs: 2000, durationMs: 1200 },
        { text: 'c', timeMs: 2500, durationMs: 2000 },
      ],
    });
    expect(words[0].endMs).toBe(2000);
    expect(words[1].endMs).toBe(2500);
    expect(words[2].endMs).toBe(3000);
  });

  it('estimates the last word end when no duration is supplied', () => {
    const words = buildWordTimings({
      text: 'Hello world',
      startMs: 1000,
      endMs: 8000,
      explicit: [
        { text: 'Hello', timeMs: 1000 },
        { text: 'world', timeMs: 2000 },
      ],
    });
    // world = 1 syllable -> 530 ms, not stretched to 8000.
    expect(words[0].endMs).toBe(2000);
    expect(words[1].endMs).toBe(2000 + 530);
  });

  it('skips a mixed explicit word with zero duration gracefully', () => {
    const words = buildWordTimings({
      text: 'a b',
      startMs: 0,
      endMs: 1000,
      explicit: [
        { text: 'a', timeMs: 0, durationMs: 0 },
        { text: 'b', timeMs: 600, durationMs: 300 },
      ],
    });
    expect(words[0].endMs).toBe(600);
    expect(words[1].endMs).toBe(900);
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
      // again = 2 syllables -> 300 + 460 = 760 ms, so it ends at 4960 instead of stretching to 5000.
      { text: 'again', startMs: 4200, endMs: 4960 },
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
    // c = 1 syllable -> 530 ms estimated.
    expect(words[2].endMs).toBe(4530);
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
