import { describe, expect, it } from 'vitest';
import { cleanLyricText, hasTimedLines, joinWordTexts, parseLrc, timestampToMs } from '../../src/core/lyrics/lrc';

describe('timestampToMs', () => {
  it('converts minutes, seconds and fractional digits', () => {
    expect(timestampToMs('00', '12')).toBe(12000);
    expect(timestampToMs('01', '02', '5')).toBe(62500);
    expect(timestampToMs('01', '02', '50')).toBe(62500);
    expect(timestampToMs('01', '02', '345')).toBe(62345);
    expect(timestampToMs('100', '59', '999')).toBe((100 * 60 + 59) * 1000 + 999);
  });
});

describe('cleanLyricText', () => {
  it('strips zero-width characters, normalizes unicode and collapses whitespace', () => {
    expect(cleanLyricText('  Hello\u200b   world \uFEFF ')).toBe('Hello world');
    expect(cleanLyricText('Cafe\u0301')).toBe('Caf\u00e9');
  });
});

describe('joinWordTexts', () => {
  it('inserts spaces between Latin tokens and keeps punctuation attached', () => {
    expect(joinWordTexts(['Hello', 'world'])).toBe('Hello world');
    expect(joinWordTexts(['Hello', ',', 'world', '!'])).toBe('Hello, world!');
  });

  it('never inserts spaces between CJK tokens', () => {
    expect(joinWordTexts(['\u4f60', '\u597d', '\u5417'])).toBe('\u4f60\u597d\u5417');
    expect(joinWordTexts(['\uc548', '\ub155'])).toBe('\uc548\ub155');
  });

  it('handles empty tokens', () => {
    expect(joinWordTexts(['', 'a', '', 'b'])).toBe('a b');
    expect(joinWordTexts([])).toBe('');
  });

  it('glues Urdu/Arabic words with spaces instead of running them together', () => {
    expect(joinWordTexts(['\u062f\u0644', '\u06a9\u06cc', '\u0628\u0627\u062a'])).toBe(
      '\u062f\u0644 \u06a9\u06cc \u0628\u0627\u062a',
    );
    expect(joinWordTexts(['\u0645\u0631\u062d\u0628\u0627', '\u0628\u0627\u0644\u0639\u0627\u0644\u0645'])).toBe(
      '\u0645\u0631\u062d\u0628\u0627 \u0628\u0627\u0644\u0639\u0627\u0644\u0645',
    );
  });

  it('attaches Arabic/Urdu punctuation without spaces', () => {
    expect(joinWordTexts(['\u062f\u0644', '\u060c', '\u06a9\u06cc', '\u0628\u0627\u062a'])).toBe(
      '\u062f\u0644\u060c \u06a9\u06cc \u0628\u0627\u062a',
    );
    expect(joinWordTexts(['\u06a9\u06cc\u0627', '\u061f'])).toBe('\u06a9\u06cc\u0627\u061f');
    expect(joinWordTexts(['\u0628\u0627\u062a', '\u06d4'])).toBe('\u0628\u0627\u062a\u06d4');
  });

  it('separates Cyrillic and mixed-script tokens with spaces', () => {
    expect(joinWordTexts(['\u041f\u0440\u0438\u0432\u0435\u0442', '\u043c\u0438\u0440'])).toBe(
      '\u041f\u0440\u0438\u0432\u0435\u0442 \u043c\u0438\u0440',
    );
    expect(joinWordTexts(['Hello', '\u062f\u0646\u06cc\u0627'])).toBe('Hello \u062f\u0646\u06cc\u0627');
  });
});

describe('parseLrc - NetEase YRC word timing', () => {
  it('parses YRC line headers and per-word timestamps with durations', () => {
    const parsed = parseLrc(
      '[1000,2000](1000,400,0)Hello (1500,500,0)world\n[4500,1500](4500,600,0)Second (5200,700,0)line',
    );
    expect(parsed.synced).toBe(true);
    expect(parsed.hasWordTiming).toBe(true);
    expect(parsed.lines.map((l) => [l.startMs, l.text])).toEqual([
      [1000, 'Hello world'],
      [4500, 'Second line'],
    ]);
    expect(parsed.lines[0].words).toEqual([
      { text: 'Hello', timeMs: 1000, durationMs: 400 },
      { text: 'world', timeMs: 1500, durationMs: 500 },
    ]);
    expect(parsed.lines[1].words).toEqual([
      { text: 'Second', timeMs: 4500, durationMs: 600 },
      { text: 'line', timeMs: 5200, durationMs: 700 },
    ]);
  });

  it('joins Urdu YRC words with spaces and keeps RTL text intact', () => {
    const parsed = parseLrc('[1000,1000](1000,300,0)\u062f\u0644 (1400,300,0)\u06a9\u06cc (1800,200,0)\u0628\u0627\u062a');
    const line = parsed.lines[0];
    expect(line.text).toBe('\u062f\u0644 \u06a9\u06cc \u0628\u0627\u062a');
    expect(line.words?.map((w) => [w.text, w.timeMs, w.durationMs])).toEqual([
      ['\u062f\u0644', 1000, 300],
      ['\u06a9\u06cc', 1400, 300],
      ['\u0628\u0627\u062a', 1800, 200],
    ]);
  });

  it('emits leading untagged YRC text as a word anchored to the line start', () => {
    const parsed = parseLrc('[1000,1000]Oh (1200,200,0)baby');
    expect(parsed.lines[0].text).toBe('Oh baby');
    expect(parsed.lines[0].words).toEqual([
      { text: 'Oh', timeMs: 1000 },
      { text: 'baby', timeMs: 1200, durationMs: 200 },
    ]);
  });

  it('applies [offset] to YRC line and word timestamps', () => {
    const parsed = parseLrc('[offset:100]\n[1000,500](1000,200,0)One (1200,300,0)two');
    expect(parsed.offsetMs).toBe(100);
    expect(parsed.lines[0].startMs).toBe(900);
    expect(parsed.lines[0].words).toEqual([
      { text: 'One', timeMs: 900, durationMs: 200 },
      { text: 'two', timeMs: 1100, durationMs: 300 },
    ]);
  });

  it('treats a wordless YRC line as a plain line-timed lyric (no word timing flag)', () => {
    const parsed = parseLrc('[1000,500]Just text\n[3000,500](3000,200,0)Real (3250,200,0)words');
    expect(parsed.synced).toBe(true);
    expect(parsed.lines[0]).toMatchObject({ startMs: 1000, text: 'Just text' });
    expect(parsed.lines[0].words).toBeUndefined();
    expect(parsed.lines[1].words).toHaveLength(2);
    expect(parsed.hasWordTiming).toBe(true);
  });

  it('omits zero-duration word timings safely', () => {
    const parsed = parseLrc('[1000,500](1000,0,0)One (1200,0,0)two');
    expect(parsed.lines[0].words).toEqual([
      { text: 'One', timeMs: 1000 },
      { text: 'two', timeMs: 1200 },
    ]);
  });

  it('leaves YRC-shaped lines without numeric word tags as plain text', () => {
    const parsed = parseLrc('[1000,2000]Hello world');
    expect(parsed.synced).toBe(true);
    expect(parsed.hasWordTiming).toBe(false);
    expect(parsed.lines).toEqual([{ startMs: 1000, text: 'Hello world' }]);
  });
});

describe('parseLrc - standard and offset files', () => {
  it('parses timestamps, skips metadata and sorts lines', () => {
    const raw = [
      '[ar:Artist]',
      '[ti:Song]',
      '[00:20.00]Second line',
      '[00:02.50]First line',
      '',
      '[01:02.345]Third line',
    ].join('\n');
    const parsed = parseLrc(raw);
    expect(parsed.synced).toBe(true);
    expect(parsed.hasWordTiming).toBe(false);
    expect(parsed.offsetMs).toBe(0);
    expect(parsed.lines.map((l) => l.startMs)).toEqual([2500, 20000, 62345]);
    expect(parsed.lines.map((l) => l.text)).toEqual(['First line', 'Second line', 'Third line']);
    expect(hasTimedLines(parsed)).toBe(true);
  });

  it('handles CRLF input', () => {
    const parsed = parseLrc('[00:01.00]One\r\n[00:02.00]Two\r\n');
    expect(parsed.lines).toHaveLength(2);
    expect(parsed.lines[1].text).toBe('Two');
  });

  it('applies a positive [offset] by making lyrics appear earlier', () => {
    const parsed = parseLrc('[offset:500]\n[00:10.00]Line');
    expect(parsed.offsetMs).toBe(500);
    expect(parsed.lines[0].startMs).toBe(9500);
  });

  it('applies a negative [offset] by making lyrics appear later', () => {
    const parsed = parseLrc('[offset:-250]\n[00:10.00]Line');
    expect(parsed.offsetMs).toBe(-250);
    expect(parsed.lines[0].startMs).toBe(10250);
  });

  it('never produces negative timestamps', () => {
    const parsed = parseLrc('[offset:5000]\n[00:01.00]Early');
    expect(parsed.lines[0].startMs).toBe(0);
  });

  it('expands multiple timestamps on a single line', () => {
    const parsed = parseLrc('[00:10.00][00:20.00]Chorus line\n[00:30.00]Outro');
    expect(parsed.lines.map((l) => [l.startMs, l.text])).toEqual([
      [10000, 'Chorus line'],
      [20000, 'Chorus line'],
      [30000, 'Outro'],
    ]);
  });

  it('drops duplicate timestamps keeping the first occurrence', () => {
    const parsed = parseLrc('[00:05.00]First\n[00:05.00]Duplicate\n[00:09.00]Later');
    expect(parsed.lines.map((l) => l.text)).toEqual(['First', 'Later']);
  });

  it('keeps a line whose timestamp is at zero', () => {
    const parsed = parseLrc('[00:00.00]Start');
    expect(parsed.lines[0].startMs).toBe(0);
    expect(parseLrc('[ar:x]').offsetMs).toBe(0);
  });

  it('skips empty timed lines', () => {
    const parsed = parseLrc('[00:01.00]\n[00:02.00]Real');
    expect(parsed.lines).toHaveLength(1);
    expect(parsed.lines[0].text).toBe('Real');
  });
});

describe('parseLrc - enhanced word timings', () => {
  it('parses per-word <mm:ss.xx> tags', () => {
    const parsed = parseLrc('[00:10.00]<00:10.00>Hello <00:10.50>world <00:11.00>');
    expect(parsed.synced).toBe(true);
    expect(parsed.hasWordTiming).toBe(true);
    const line = parsed.lines[0];
    expect(line.text).toBe('Hello world');
    expect(line.words).toEqual([
      { text: 'Hello', timeMs: 10000 },
      { text: 'world', timeMs: 10500 },
    ]);
  });

  it('emits leading untagged text as a word anchored to the line time', () => {
    const parsed = parseLrc('[00:05.00]Oh <00:05.20>baby');
    expect(parsed.lines[0].words).toEqual([
      { text: 'Oh', timeMs: 5000 },
      { text: 'baby', timeMs: 5200 },
    ]);
    expect(parsed.lines[0].text).toBe('Oh baby');
  });

  it('handles CJK words without inserting spaces', () => {
    const parsed = parseLrc('[00:03.00]<00:03.00>\u4f60<00:03.40>\u597d<00:03.80>\u5417');
    expect(parsed.lines[0].text).toBe('\u4f60\u597d\u5417');
    expect(parsed.lines[0].words?.map((w) => w.timeMs)).toEqual([3000, 3400, 3800]);
  });

  it('shifts word times by the offset and for repeated timestamps', () => {
    const parsed = parseLrc('[offset:100]\n[00:10.00][00:20.00]<00:10.00>One <00:10.50>two');
    expect(parsed.lines).toHaveLength(2);
    expect(parsed.lines[0].startMs).toBe(9900);
    expect(parsed.lines[0].words?.map((w) => w.timeMs)).toEqual([9900, 10400]);
    expect(parsed.lines[1].startMs).toBe(19900);
    expect(parsed.lines[1].words?.map((w) => w.timeMs)).toEqual([19900, 20400]);
  });

  it('falls back to line timing when word tags are malformed and yield no text', () => {
    const parsed = parseLrc('[00:01.00]<not a tag>');
    expect(parsed.synced).toBe(true);
    expect(parsed.hasWordTiming).toBe(false);
    expect(parsed.lines[0].text).toBe('<not a tag>');
  });
});

describe('parseLrc - plain fallback and malformed input', () => {
  it('returns plain lines (minus metadata tags) when no timestamps exist', () => {
    const parsed = parseLrc('[ar:Someone]\n[ti:Thing]\nJust some words\n\nMore words\n[by:me]');
    expect(parsed.synced).toBe(false);
    expect(parsed.lines.map((l) => l.text)).toEqual(['Just some words', 'More words']);
    expect(hasTimedLines(parsed)).toBe(false);
  });

  it('returns an empty plain document for blank input', () => {
    const parsed = parseLrc('   \n\n ');
    expect(parsed.synced).toBe(false);
    expect(parsed.lines).toEqual([]);
  });

  it('treats a mix of timed and untimed lines as synced (untimed lines are dropped)', () => {
    const parsed = parseLrc('[00:01.00]Timed\nUntimed stray\n[00:03.00]Also timed');
    expect(parsed.synced).toBe(true);
    expect(parsed.lines.map((l) => l.text)).toEqual(['Timed', 'Also timed']);
  });

  it('does not throw on malformed tags', () => {
    const parsed = parseLrc('[offset:abc]\n[00:xx]bad\n[999:99.999]big');
    expect(parsed.synced).toBe(true);
    expect(parsed.lines).toHaveLength(1);
  });
});
