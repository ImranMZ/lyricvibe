import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseTimeText, SpotifyDomClock } from '../../src/core/sync/spotifyDomClock';
import type { ClockEvent } from '../../src/core/sync/clock';
import { clockNow } from './fakes';

afterEach(() => {
  vi.useRealTimers();
});

interface FakeSpotifyNodes {
  pos: string | null;
  dur: string | null;
  label: string | null;
}

function fakeSpotifyDoc(state: FakeSpotifyNodes): { doc: Document; nodes: FakeSpotifyNodes } {
  const nodes = { ...state };
  const doc = {
    querySelector(selector: string) {
      if (selector === '[data-testid="playback-position"]') {
        return nodes.pos === null ? null : { textContent: nodes.pos };
      }
      if (selector === '[data-testid="playback-duration"]') {
        return nodes.dur === null ? null : { textContent: nodes.dur };
      }
      if (selector === '[data-testid="control-button-playpause"]') {
        return nodes.label === null
          ? null
          : {
              getAttribute(name: string) {
                return name === 'aria-label' ? nodes.label : name === 'data-testid' ? 'control-button-playpause' : null;
              },
            };
      }
      return null;
    },
  } as unknown as Document;
  return { doc, nodes };
}

describe('parseTimeText', () => {
  it('parses m:ss and h:mm:ss into milliseconds', () => {
    expect(parseTimeText('0:00')).toBe(0);
    expect(parseTimeText('1:05')).toBe(65_000);
    expect(parseTimeText('01:05')).toBe(65_000);
    expect(parseTimeText('12:34')).toBe(754_000);
    expect(parseTimeText('1:00:00')).toBe(3_600_000);
    expect(parseTimeText('2:03:04')).toBe((2 * 3600 + 3 * 60 + 4) * 1000);
    expect(parseTimeText(' 3:20 ')).toBe(200_000);
  });

  it('returns null for malformed text', () => {
    expect(parseTimeText('')).toBeNull();
    expect(parseTimeText('abc')).toBeNull();
    expect(parseTimeText('1:234:05')).toBeNull();
    expect(parseTimeText('1:5')).toBeNull();
    expect(parseTimeText('1:05:')).toBeNull();
    expect(parseTimeText('1:234:05')).toBeNull();
    expect(parseTimeText('-1:05')).toBeNull();
    expect(parseTimeText('1:05.5')).toBeNull();
    expect(parseTimeText('1:2:3:4')).toBeNull();
  });
});

describe('SpotifyDomClock', () => {
  it('polls position, duration and play state immediately and then on the interval', () => {
    vi.useFakeTimers();
    const { doc, nodes } = fakeSpotifyDoc({ pos: '1:05', dur: '3:20', label: 'Pause' });
    const c = clockNow(0);
    const clock = new SpotifyDomClock({ doc, now: c.now, pollMs: 250 });
    expect(clock.kind).toBe('spotify-dom');
    expect(clock.hasTime()).toBe(true);
    expect(clock.fresh()).toBe(true);
    expect(clock.positionMs()).toBe(65_000);
    expect(clock.durationMs()).toBe(200_000);
    expect(clock.rate()).toBe(1);
    expect(clock.isPlaying()).toBe(true);

    c.advance(1000);
    expect(clock.positionMs()).toBe(66_000);

    const events: ClockEvent[] = [];
    clock.subscribe((ev) => events.push(ev));
    nodes.pos = '1:10';
    c.advance(250);
    vi.advanceTimersByTime(250);
    // The sampled position (70 s) jumped by more than the 1200 ms snap threshold over the prediction.
    expect(events).toEqual([{ type: 'seek', positionMs: 70_000 }]);
    expect(clock.positionMs()).toBe(70_000);
    clock.dispose();
  });

  it('treats a Play label as paused and emits pause when the state flips', () => {
    vi.useFakeTimers();
    const { doc, nodes } = fakeSpotifyDoc({ pos: '0:10', dur: '1:00', label: 'Pause' });
    const c = clockNow(0);
    const clock = new SpotifyDomClock({ doc, now: c.now, pollMs: 100 });
    const events: ClockEvent[] = [];
    clock.subscribe((ev) => events.push(ev));
    expect(clock.isPlaying()).toBe(true);

    nodes.label = 'Play';
    nodes.pos = '0:10';
    c.advance(100);
    vi.advanceTimersByTime(100);
    expect(events).toEqual([{ type: 'pause' }]);
    expect(clock.isPlaying()).toBe(false);
    expect(clock.positionMs()).toBe(10_000);

    c.advance(500);
    expect(clock.positionMs()).toBe(10_000);

    nodes.label = 'Pause';
    nodes.pos = '0:11';
    c.advance(100);
    vi.advanceTimersByTime(100);
    expect(events).toEqual([{ type: 'pause' }, { type: 'play' }]);
    expect(clock.isPlaying()).toBe(true);
    expect(clock.positionMs()).toBe(11_000);
    clock.dispose();
  });

  it('keeps the previous play state when the button is missing or unlabelled', () => {
    vi.useFakeTimers();
    const { doc, nodes } = fakeSpotifyDoc({ pos: '0:10', dur: null, label: null });
    const c = clockNow(0);
    const clock = new SpotifyDomClock({ doc, now: c.now, pollMs: 100 });
    expect(clock.hasTime()).toBe(true);
    expect(clock.isPlaying()).toBe(false);
    expect(clock.durationMs()).toBe(0);
    expect(clock.positionMs()).toBe(10_000);

    nodes.label = 'Pause';
    c.advance(100);
    vi.advanceTimersByTime(100);
    expect(clock.isPlaying()).toBe(true);

    // Label disappears: the inner clock keeps its playing state.
    nodes.label = null;
    c.advance(100);
    vi.advanceTimersByTime(100);
    expect(clock.isPlaying()).toBe(true);
    clock.dispose();
  });

  it('does nothing until a valid position text appears', () => {
    vi.useFakeTimers();
    const { doc, nodes } = fakeSpotifyDoc({ pos: null, dur: '3:00', label: 'Pause' });
    const c = clockNow(0);
    const clock = new SpotifyDomClock({ doc, now: c.now, pollMs: 100 });
    expect(clock.hasTime()).toBe(false);
    expect(clock.fresh()).toBe(false);
    expect(clock.positionMs()).toBe(0);
    expect(clock.isPlaying()).toBe(false);
    expect(clock.durationMs()).toBe(0);

    nodes.pos = 'garbage';
    c.advance(100);
    vi.advanceTimersByTime(100);
    expect(clock.hasTime()).toBe(false);

    nodes.pos = '0:05';
    c.advance(100);
    vi.advanceTimersByTime(100);
    expect(clock.hasTime()).toBe(true);
    expect(clock.fresh()).toBe(true);
    expect(clock.positionMs()).toBe(5000);
    expect(clock.durationMs()).toBe(180_000);
    expect(clock.isPlaying()).toBe(true);
    clock.dispose();
  });

  it('keeps polling after DOM errors and stops after dispose', () => {
    vi.useFakeTimers();
    let broken = false;
    const node = { textContent: '0:20' };
    const doc = {
      querySelector(selector: string) {
        if (broken) throw new Error('detached');
        if (selector === '[data-testid="playback-position"]') return node;
        if (selector === '[data-testid="control-button-playpause"]') {
          return { getAttribute: () => 'Pause' };
        }
        return null;
      },
    } as unknown as Document;
    const c = clockNow(0);
    const clock = new SpotifyDomClock({ doc, now: c.now, pollMs: 100 });
    expect(clock.hasTime()).toBe(true);
    expect(clock.isPlaying()).toBe(true);

    broken = true;
    node.textContent = '0:30';
    c.advance(100);
    vi.advanceTimersByTime(100);
    expect(clock.positionMs()).toBe(20_100);

    broken = false;
    c.advance(100);
    vi.advanceTimersByTime(100);
    expect(clock.positionMs()).toBe(30_000);

    clock.dispose();
    c.advance(1000);
    vi.advanceTimersByTime(1000);
    expect(clock.positionMs()).toBe(31_000);
  });

  it('uses default options safely', () => {
    vi.useFakeTimers();
    const c = clockNow(0);
    const { doc } = fakeSpotifyDoc({ pos: '0:01', dur: '0:05', label: 'Pause' });
    const clock = new SpotifyDomClock({ doc, now: c.now });
    const listener = vi.fn();
    const unsub = clock.subscribe(listener);
    c.advance(250);
    vi.advanceTimersByTime(250);
    // Position moved from 1000 to 1000 predicted; no snap event emitted.
    expect(listener).not.toHaveBeenCalled();
    unsub();
    clock.dispose();
  });
});
