import { describe, expect, it } from 'vitest';
import { parseLrc } from '../../src/core/lyrics/lrc';
import {
  DEFAULT_LAYOUTS,
  TAG_OPENERS,
  SETUP_OPENERS,
  classifyRole,
  composeLayers,
  layoutFor,
  prepareLyrics,
} from '../../src/core/lyrics/prepare';
import { buildWordTimings } from '../../src/core/lyrics/wordTiming';

function wordsFor(text: string): { text: string; startMs: number; endMs: number }[] {
  return buildWordTimings({ text, startMs: 0, endMs: 4000 });
}

describe('classifyRole', () => {
  it('tags short lines that begin with copula / negation openers', () => {
    expect(TAG_OPENERS.test('is')).toBe(true);
    expect(classifyRole('Is this real', 3, false)).toBe('tag');
    expect(classifyRole('Never again', 2, false)).toBe('tag');
    expect(classifyRole('Only you', 2, false)).toBe('tag');
  });

  it('does not tag opener words when they are only a prefix of another word', () => {
    expect(classifyRole('Island in the sun tonight', 5, false)).not.toBe('tag');
    expect(classifyRole('Nothing else matters at all here', 6, false)).not.toBe('tag');
  });

  it('treats repeated, short or exclamatory lines as punch', () => {
    expect(classifyRole('Anything at all here', 4, true)).toBe('punch');
    expect(classifyRole('Hold on', 2, false)).toBe('punch');
    expect(classifyRole('Short', 1, false)).toBe('punch');
    expect(classifyRole('We are the champions!', 4, false)).toBe('punch');
    expect(classifyRole('Running down a dream tonight!', 5, false)).toBe('punch');
  });

  it('classifies long or punctuated lines as mixed', () => {
    expect(classifyRole('one two three four five six seven eight', 8, false)).toBe('mixed');
    expect(classifyRole('Hello, world again today', 4, false)).toBe('mixed');
    expect(classifyRole('When the night is falling over me', 7, false)).toBe('mixed');
    expect(SETUP_OPENERS.test('when')).toBe(true);
  });

  it('defaults to main for ordinary mid-length lines', () => {
    expect(classifyRole('Walking through the city lights', 5, false)).toBe('main');
    expect(classifyRole('Counting every star tonight', 4, false)).toBe('main');
  });
});

describe('composeLayers', () => {
  it('returns no layers without words', () => {
    expect(composeLayers([], 'main')).toEqual([]);
  });

  it('keeps a single main or tag layer for non-mixed roles', () => {
    const words = wordsFor('one two three four five');
    expect(composeLayers(words, 'main')).toEqual([{ kind: 'main', wordStart: 0, wordEnd: 5 }]);
    expect(composeLayers(words, 'punch')).toEqual([{ kind: 'main', wordStart: 0, wordEnd: 5 }]);
    expect(composeLayers(words, 'tag')).toEqual([{ kind: 'tag', wordStart: 0, wordEnd: 5 }]);
  });

  it('splits mixed lines with at least four words into support + main', () => {
    const words = wordsFor('When the night, is falling over me');
    const layers = composeLayers(words, 'mixed');
    expect(layers).toHaveLength(2);
    expect(layers[0].kind).toBe('support');
    expect(layers[1].kind).toBe('main');
    expect(layers[0].wordStart).toBe(0);
    expect(layers[0].wordEnd).toBe(layers[1].wordStart);
    expect(layers[1].wordEnd).toBe(words.length);
    // split follows the comma after "night,"
    const splitIdx = words.findIndex((w) => w.text.endsWith(','));
    expect(layers[1].wordStart).toBe((splitIdx >= 0 ? splitIdx : layers[1].wordStart - 1) + 1);
  });

  it('falls back to proportional split when no punctuation exists', () => {
    const words = wordsFor('one two three four five six seven eight');
    const layers = composeLayers(words, 'mixed');
    expect(layers[0].wordEnd).toBe(Math.ceil(words.length * 0.4));
    expect(layers[1].wordEnd).toBe(words.length);
  });

  it('does not split mixed lines with fewer than four words', () => {
    const words = wordsFor('one, two');
    expect(composeLayers(words, 'mixed')).toEqual([{ kind: 'main', wordStart: 0, wordEnd: 2 }]);
  });
});

describe('layoutFor', () => {
  it('cycles through the default layouts per role', () => {
    expect(layoutFor(undefined, 'main', 0)).toBe(DEFAULT_LAYOUTS.main[0]);
    expect(layoutFor(undefined, 'main', 1)).toBe(DEFAULT_LAYOUTS.main[1]);
    expect(layoutFor(undefined, 'main', DEFAULT_LAYOUTS.main.length)).toBe(DEFAULT_LAYOUTS.main[0]);
    expect(layoutFor(undefined, 'punch', 3)).toBe('right');
  });

  it('handles negative indices and custom cycles', () => {
    expect(layoutFor({ main: ['a', 'b'] }, 'main', -1)).toBe('b');
    expect(layoutFor({ main: ['a', 'b'] }, 'main', 5)).toBe('b');
    expect(layoutFor({ main: [] }, 'main', 0)).toBe(DEFAULT_LAYOUTS.main[0]);
  });
});

describe('prepareLyrics - synced documents', () => {
  const raw = [
    '[00:02.00]Walking through the city lights',
    '[00:06.00]Is this real',
    '[00:09.00]Hello, world again today',
    '[00:13.00]Hello, world again today',
    '[00:17.00]Last line here',
  ].join('\n');
  const parsed = parseLrc(raw);

  it('creates one renderable line per parsed line with computed timings', () => {
    const lines = prepareLyrics(parsed, { durationMs: 40_000 });
    expect(lines).toHaveLength(5);
    expect(lines.map((l) => l.index)).toEqual([0, 1, 2, 3, 4]);
    expect(lines[0]).toMatchObject({
      startMs: 2000,
      endMs: 6000,
      text: 'Walking through the city lights',
      hasExplicitWordTiming: false,
      source: 'line',
      role: 'main',
      layoutHint: 'center',
    });
    expect(lines[1].role).toBe('tag');
    expect(lines[2].role).toBe('mixed');
    expect(lines[3].role).toBe('punch'); // repeated consecutive line
    expect(lines[3].layoutHint).toBe('right');
    for (const line of lines) {
      expect(line.words.length).toBeGreaterThan(0);
      expect(line.clearAtMs).toBeGreaterThan(line.startMs);
      expect(line.clearAtMs).toBeLessThanOrEqual(line.endMs);
    }
  });

  it('uses the known duration for the final line end, never shorter than 1.5 s after start', () => {
    const withDuration = prepareLyrics(parsed, { durationMs: 40_000 });
    expect(withDuration[4].endMs).toBe(40_000);
    const shortDuration = prepareLyrics(parsed, { durationMs: 17_000 });
    // the known duration is not past the line start, so it falls back to start + 4.5 s
    expect(shortDuration[4].endMs).toBe(17_000 + 4500);
    expect(shortDuration[4].clearAtMs).toBeLessThanOrEqual(shortDuration[4].endMs);
  });

  it('defaults the last line to a 4.5 s display when duration is unknown', () => {
    const lines = prepareLyrics(parsed);
    expect(lines[4].endMs).toBe(17_000 + 4500);
  });

  it('clears a line 500 ms after its final word finishes, never past the next line', () => {
    const lines = prepareLyrics(parsed);
    // 5 words sing for 3110 ms; the line lingers 500 ms after the last word, then clears at 5610.
    expect(lines[0].words[lines[0].words.length - 1].endMs).toBe(2000 + 3110);
    expect(lines[0].clearAtMs).toBe(2000 + 3110 + 500);
    expect(lines[0].clearAtMs).toBeLessThan(lines[0].endMs);

    const tight = prepareLyrics(parseLrc('[00:01.00]A\n[00:02.50]B'));
    // "A" sings for 530 ms (ends 1530), clears 500 ms later at 2030, before the next line at 2500.
    expect(tight[0].clearAtMs).toBe(1000 + 530 + 500);

    const roomy = prepareLyrics(parseLrc('[00:01.00]A\n[00:09.00]B'));
    // Long gap: the line still clears shortly after it is sung instead of lingering for 8 s.
    expect(roomy[0].clearAtMs).toBe(1000 + 530 + 500);
    expect(roomy[0].clearAtMs).toBeLessThan(roomy[0].endMs);

    // Without a following line the clear time is capped at the line's own end.
    const single = prepareLyrics(parseLrc('[00:01.00]A'), { durationMs: 20_000 });
    expect(single[0].endMs).toBe(20_000);
    expect(single[0].clearAtMs).toBe(2030);
  });

  it('keeps explicit (YRC) word durations when computing the clear time', () => {
    const yrc = parseLrc(
      '[1000,2000](1000,400,0)Hello (1500,600,0)world\n[4000,1000](4000,500,0)Next (4600,300,0)line',
    );
    const lines = prepareLyrics(yrc);
    expect(lines[0].hasExplicitWordTiming).toBe(true);
    expect(lines[0].words).toEqual([
      { text: 'Hello', startMs: 1000, endMs: 1400 },
      { text: 'world', startMs: 1500, endMs: 2100 },
    ]);
    expect(lines[0].clearAtMs).toBe(2100 + 500);
  });

  it('applies layout cycles and enhanced word timing metadata', () => {
    const enhanced = parseLrc(
      '[00:02.00]<00:02.00>Hello <00:02.40>there <00:02.80>my <00:03.10>old <00:03.40>friend\n[00:05.00]Next line here friend',
    );
    const lines = prepareLyrics(enhanced, { layoutCycles: { main: ['upper-left'] } });
    expect(lines[0].hasExplicitWordTiming).toBe(true);
    expect(lines[0].source).toBe('enhanced');
    expect(lines[0].words[0].startMs).toBe(2000);
    expect(lines[0].words[1].startMs).toBe(2400);
    expect(lines[0].layoutHint).toBe('upper-left');
    expect(lines[1].source).toBe('line');
  });
});

describe('prepareLyrics - plain documents', () => {
  it('spreads plain lines evenly across the known duration', () => {
    const parsed = parseLrc('First plain line\n\nSecond plain line\nThird plain line');
    const lines = prepareLyrics(parsed, { durationMs: 30_000 });
    expect(lines).toHaveLength(3);
    expect(lines.map((l) => [l.startMs, l.endMs])).toEqual([
      [0, 10_000],
      [10_000, 20_000],
      [20_000, 30_000],
    ]);
    expect(lines.every((l) => l.source === 'plain')).toBe(true);
    expect(lines.every((l) => l.clearAtMs === l.endMs)).toBe(true);
    expect(lines.every((l) => !l.hasExplicitWordTiming)).toBe(true);
  });

  it('uses 3 s per line when duration is unknown', () => {
    const parsed = parseLrc('One\nTwo');
    const lines = prepareLyrics(parsed);
    expect(lines.map((l) => [l.startMs, l.endMs])).toEqual([
      [0, 3000],
      [3000, 6000],
    ]);
  });

  it('returns empty for documents with no usable lines', () => {
    expect(prepareLyrics(parseLrc(''))).toEqual([]);
    expect(prepareLyrics(parseLrc('   \n\n'))).toEqual([]);
    expect(prepareLyrics(parseLrc('[ar:Only meta]'))).toEqual([]);
  });
});
