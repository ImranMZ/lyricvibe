import { afterEach, describe, expect, it, vi } from 'vitest';
import { ElementClock } from '../../src/core/sync/elementClock';
import { FallbackClock } from '../../src/core/sync/fallbackClock';
import { PositionStateClock } from '../../src/core/sync/positionClock';
import { ClockManager } from '../../src/core/sync/clockManager';
import type { ClockEvent } from '../../src/core/sync/clock';
import { clockNow, fakeMedia } from './fakes';

afterEach(() => {
  vi.useRealTimers();
});

describe('FallbackClock', () => {
  it('free-runs at 1x while playing and clamps to the duration', () => {
    const c = clockNow(100);
    const clock = new FallbackClock({ startMs: 500, durationMs: 4000, now: c.now });
    expect(clock.kind).toBe('fallback');
    expect(clock.positionMs()).toBe(500);
    c.advance(1000);
    expect(clock.positionMs()).toBe(1500);
    expect(clock.isPlaying()).toBe(true);
    expect(clock.rate()).toBe(1);
    expect(clock.durationMs()).toBe(4000);
    c.advance(10_000);
    expect(clock.positionMs()).toBe(4000);
  });

  it('does not advance when paused and never goes below zero', () => {
    const c = clockNow(0);
    const clock = new FallbackClock({ startMs: -50, playing: false, now: c.now });
    c.advance(5000);
    expect(clock.positionMs()).toBe(0);
    expect(clock.isPlaying()).toBe(false);
  });

  it('rebase restores a zero duration limit and rebases the anchor', () => {
    const c = clockNow(0);
    const clock = new FallbackClock({ now: c.now });
    c.advance(100);
    clock.rebase(2000, true, 10_000);
    expect(clock.positionMs()).toBe(2000);
    expect(clock.durationMs()).toBe(10_000);
    c.advance(500);
    expect(clock.positionMs()).toBe(2500);
  });

  it('dispose clears listeners', () => {
    const clock = new FallbackClock();
    const listener = vi.fn();
    clock.subscribe(listener);
    clock.dispose();
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('PositionStateClock', () => {
  it('emits play on the first sample and interpolates while playing', () => {
    const c = clockNow(0);
    const clock = new PositionStateClock({ now: c.now });
    const events: ClockEvent[] = [];
    clock.subscribe((ev) => events.push(ev));

    clock.push({ positionMs: 10_000, durationMs: 200_000, playbackRate: 1, playbackState: 'playing', wallMs: 0 }, 0);
    expect(events).toEqual([{ type: 'play' }]);
    expect(clock.hasSample()).toBe(true);
    expect(clock.fresh(0)).toBe(true);
    expect(clock.durationMs()).toBe(200_000);
    c.advance(500);
    expect(clock.positionMs()).toBe(10_500);
    expect(clock.msSinceSample()).toBe(500);
    expect(clock.fresh(400)).toBe(false);
    // capped at duration
    c.advance(500_000);
    expect(clock.positionMs()).toBe(200_000);
  });

  it('emits pause / play on state changes and anchors immediately', () => {
    const c = clockNow(0);
    const clock = new PositionStateClock({ now: c.now });
    const events: ClockEvent[] = [];
    clock.subscribe((ev) => events.push(ev));

    clock.push({ positionMs: 5000, durationMs: 100_000, playbackRate: 1, playbackState: 'paused' }, 0);
    expect(events).toEqual([{ type: 'pause' }]);
    c.advance(1000);
    expect(clock.positionMs()).toBe(5000);
    expect(clock.isPlaying()).toBe(false);

    clock.push({ positionMs: 5050, durationMs: 100_000, playbackRate: 1, playbackState: 'playing' }, 0);
    expect(events).toEqual([{ type: 'pause' }, { type: 'play' }]);
    expect(clock.positionMs()).toBe(5050);
  });

  it('snaps and emits seek for jumps above the threshold', () => {
    const c = clockNow(0);
    const clock = new PositionStateClock({ now: c.now, snapThresholdMs: 600 });
    const events: ClockEvent[] = [];
    clock.push({ positionMs: 1000, durationMs: 100_000, playbackRate: 1, playbackState: 'playing' }, 0);
    clock.subscribe((ev) => events.push(ev));
    // predicted at t=200 is 1200; jump to 50_000
    c.advance(200);
    clock.push({ positionMs: 50_000, durationMs: 100_000, playbackRate: 1, playbackState: 'playing' }, 0);
    expect(events).toEqual([{ type: 'seek', positionMs: 50_000 }]);
    expect(clock.positionMs()).toBe(50_000);
  });

  it('slews small deltas without emitting events', () => {
    const c = clockNow(0);
    const clock = new PositionStateClock({ now: c.now, slewFactor: 0.25 });
    const events: ClockEvent[] = [];
    clock.push({ positionMs: 1000, durationMs: 100_000, playbackRate: 1, playbackState: 'playing' }, 0);
    clock.subscribe((ev) => events.push(ev));
    c.advance(200); // predicted 1200
    clock.push({ positionMs: 1300, durationMs: 100_000, playbackRate: 1, playbackState: 'playing' }, 0);
    // new anchor = 1300 - 100 * 0.75 = 1225
    expect(events).toEqual([]);
    expect(clock.positionMs()).toBe(1225);
    c.advance(100);
    expect(clock.positionMs()).toBe(1325);
  });

  it('compensates for sample age using the sample wall time', () => {
    const c = clockNow(0);
    const clock = new PositionStateClock({ now: c.now });
    clock.push(
      { positionMs: 1000, durationMs: 100_000, playbackRate: 2, playbackState: 'playing', wallMs: 5000 },
      5200,
    );
    // age 200 ms at rate 2 -> 1400
    expect(clock.positionMs()).toBe(1400);
    c.advance(60);
    expect(clock.positionMs()).toBe(1520);
    expect(clock.rate()).toBe(2);
  });

  it('caps extrapolation of stale samples and ignores invalid positions', () => {
    const c = clockNow(0);
    const clock = new PositionStateClock({ now: c.now, maxSampleAgeMs: 500 });
    clock.push(
      { positionMs: 1000, durationMs: 100_000, playbackRate: 1, playbackState: 'playing', wallMs: 0 },
      5000,
    );
    expect(clock.positionMs()).toBe(1500);
    const before = clock.positionMs();
    clock.push({ positionMs: Number.NaN, durationMs: 1, playbackRate: 1, playbackState: 'paused' }, 0);
    expect(clock.positionMs()).toBe(before);
    const empty = new PositionStateClock({ now: c.now });
    expect(empty.positionMs()).toBe(0);
    expect(empty.msSinceSample()).toBe(Infinity);
    expect(empty.fresh()).toBe(false);
  });

  it('pushSeq drops outdated sequence numbers', () => {
    const c = clockNow(0);
    const clock = new PositionStateClock({ now: c.now });
    const sample = { positionMs: 1000, durationMs: 100_000, playbackRate: 1, playbackState: 'playing' as const };
    clock.pushSeq(2, sample, 0);
    clock.pushSeq(2, { ...sample, positionMs: 9000 }, 0);
    clock.pushSeq(1, { ...sample, positionMs: 8000 }, 0);
    expect(clock.positionMs()).toBe(1000);
    clock.pushSeq(3, { ...sample, positionMs: 3000 }, 0);
    expect(clock.positionMs()).toBe(3000);
  });

  it('defaults invalid playback rate to 1 and keeps the previous duration when absent', () => {
    const c = clockNow(0);
    const clock = new PositionStateClock({ now: c.now });
    clock.push({ positionMs: 1000, durationMs: 100_000, playbackRate: 1, playbackState: 'playing' }, 0);
    c.advance(100);
    clock.push(
      { positionMs: 1100, durationMs: 0, playbackRate: 0, playbackState: 'playing' },
      0,
    );
    expect(clock.rate()).toBe(1);
    expect(clock.durationMs()).toBe(100_000);
  });

  it('dispose removes listeners', () => {
    const c = clockNow(0);
    const clock = new PositionStateClock({ now: c.now });
    const listener = vi.fn();
    clock.subscribe(listener);
    clock.dispose();
    clock.push({ positionMs: 1000, durationMs: 1000, playbackRate: 1, playbackState: 'playing' }, 0);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('ElementClock', () => {
  it('interpolates from the element position while playing', () => {
    const el = fakeMedia({ currentTime: 10, duration: 200, paused: false });
    const c = clockNow(0);
    const clock = new ElementClock(el, { now: c.now, noInterval: true });
    expect(clock.kind).toBe('element');
    expect(clock.valid()).toBe(true);
    expect(clock.durationMs()).toBe(200_000);
    expect(clock.isPlaying()).toBe(true);
    expect(clock.positionMs()).toBe(10_000);
    c.advance(250);
    expect(clock.positionMs()).toBe(10_250);
    clock.dispose();
    expect(el.listenerCount('play')).toBe(0);
    expect(el.listenerCount('pause')).toBe(0);
  });

  it('respects playback rate and caps at duration', () => {
    const el = fakeMedia({ currentTime: 5, duration: 10, paused: false, playbackRate: 2 });
    const c = clockNow(0);
    const clock = new ElementClock(el, { now: c.now, noInterval: true });
    expect(clock.rate()).toBe(2);
    c.advance(1000);
    expect(clock.positionMs()).toBe(7000);
    c.advance(10_000);
    expect(clock.positionMs()).toBe(10_000);
    el.playbackRate = 0;
    expect(clock.rate()).toBe(1);
    clock.dispose();
  });

  it('emits pause and freezes position when the element pauses', () => {
    const el = fakeMedia({ currentTime: 10, duration: 200, paused: false });
    const c = clockNow(0);
    const clock = new ElementClock(el, { now: c.now, noInterval: true });
    const events: ClockEvent[] = [];
    clock.subscribe((ev) => events.push(ev));
    c.advance(400);
    el.currentTime = 10.4;
    el.paused = true;
    el.dispatch('pause');
    expect(events).toEqual([{ type: 'pause' }]);
    expect(clock.isPlaying()).toBe(false);
    expect(clock.positionMs()).toBe(10_400);
    c.advance(5000);
    expect(clock.positionMs()).toBe(10_400);
    // a second pause does not re-emit
    el.dispatch('pause');
    expect(events).toHaveLength(1);
    clock.dispose();
  });

  it('emits play on resume even if the pause event was missed', () => {
    const el = fakeMedia({ currentTime: 10, duration: 200, paused: false });
    const c = clockNow(0);
    const clock = new ElementClock(el, { now: c.now, noInterval: true });
    const events: ClockEvent[] = [];
    clock.subscribe((ev) => events.push(ev));
    el.paused = true;
    el.dispatch('pause');
    expect(events).toEqual([{ type: 'pause' }]);
    el.currentTime = 12;
    el.paused = false;
    el.dispatch('play');
    expect(events).toEqual([{ type: 'pause' }, { type: 'play' }]);
    expect(clock.positionMs()).toBe(12_000);
    // a second play while already playing does not re-emit
    el.dispatch('play');
    expect(events).toHaveLength(2);
    clock.dispose();
  });

  it('emits seek on seeking/seeked and re-anchors', () => {
    const el = fakeMedia({ currentTime: 10, duration: 200, paused: false });
    const c = clockNow(0);
    const clock = new ElementClock(el, { now: c.now, noInterval: true });
    const events: ClockEvent[] = [];
    clock.subscribe((ev) => events.push(ev));
    c.advance(300);
    el.currentTime = 95;
    el.dispatch('seeking');
    expect(events).toEqual([{ type: 'seek', positionMs: 95_000 }]);
    expect(clock.positionMs()).toBe(95_000);
    el.currentTime = 95.2;
    el.dispatch('seeked');
    expect(events).toEqual([
      { type: 'seek', positionMs: 95_000 },
      { type: 'seek', positionMs: 95_200 },
    ]);
    c.advance(100);
    expect(clock.positionMs()).toBe(95_300);
    clock.dispose();
  });

  it('emits rate changes and re-anchors to the element time', () => {
    const el = fakeMedia({ currentTime: 10, duration: 200, paused: false });
    const c = clockNow(0);
    const clock = new ElementClock(el, { now: c.now, noInterval: true });
    const events: ClockEvent[] = [];
    clock.subscribe((ev) => events.push(ev));
    c.advance(500);
    el.currentTime = 10.5;
    el.playbackRate = 1.5;
    el.dispatch('ratechange');
    expect(events).toEqual([{ type: 'rate', rate: 1.5 }]);
    c.advance(1000);
    expect(clock.positionMs()).toBe(12_000);
    clock.dispose();
  });

  it('treats ended as paused and metadata events as discontinuities', () => {
    const el = fakeMedia({ currentTime: 199, duration: 200, paused: false });
    const c = clockNow(0);
    const clock = new ElementClock(el, { now: c.now, noInterval: true });
    const events: ClockEvent[] = [];
    clock.subscribe((ev) => events.push(ev));
    el.dispatch('loadedmetadata');
    el.dispatch('durationchange');
    expect(events).toEqual([{ type: 'discontinuity' }, { type: 'discontinuity' }]);
    el.ended = true;
    el.currentTime = 200;
    el.dispatch('ended');
    expect(clock.isPlaying()).toBe(false);
    expect(events[2]).toEqual({ type: 'pause' });
    clock.dispose();
  });

  it('rechecks validity against readyState, duration, connection and size', () => {
    const el = fakeMedia({ currentTime: 10, duration: 200 });
    const c = clockNow(0);
    const clock = new ElementClock(el, { now: c.now, noInterval: true });
    expect(clock.valid()).toBe(true);
    el.ended = false;
    el.currentTime = 10;
    el.readyState = 0;
    expect(clock.valid()).toBe(false);
    el.readyState = 3;
    el.duration = 0.5;
    expect(clock.valid()).toBe(false);
    el.duration = 200;
    el.isConnected = false;
    expect(clock.valid()).toBe(false);
    el.isConnected = true;
    el.videoWidth = 0;
    el.readyState = 1;
    expect(clock.valid()).toBe(false);
    el.readyState = 2;
    expect(clock.valid()).toBe(true);
    clock.dispose();
    expect(clock.valid()).toBe(false);
  });

  it('sanity interval snaps on sustained drift and resumes if the element plays without an event', () => {
    vi.useFakeTimers();
    const el = fakeMedia({ currentTime: 10, duration: 200, paused: false });
    const c = clockNow(0);
    const clock = new ElementClock(el, { now: c.now, sanityIntervalMs: 250 });
    const events: ClockEvent[] = [];
    clock.subscribe((ev) => events.push(ev));
    // normal tick: element and prediction both advance smoothly
    c.advance(250);
    el.currentTime = 10.25;
    vi.advanceTimersByTime(250);
    expect(events).toEqual([]);
    expect(clock.positionMs()).toBe(10_250);

    // sustained drift: element jumps far ahead without events -> snaps and emits seek
    c.advance(400);
    el.currentTime = 50;
    vi.advanceTimersByTime(250);
    expect(events).toEqual([{ type: 'seek', positionMs: 50_000 }]);
    expect(clock.positionMs()).toBe(50_000);

    // pause event flips the clock state; sanity checks then leave a paused element alone
    el.paused = true;
    el.currentTime = 50;
    el.dispatch('pause');
    expect(clock.isPlaying()).toBe(false);
    c.advance(250);
    vi.advanceTimersByTime(250);
    expect(clock.isPlaying()).toBe(false);

    // resume without a play event: sanity check calls handlePlay and emits play
    el.paused = false;
    el.currentTime = 60;
    c.advance(250);
    vi.advanceTimersByTime(250);
    expect(events.at(-1)).toEqual({ type: 'play' });
    expect(clock.isPlaying()).toBe(true);
    expect(clock.positionMs()).toBe(60_000);
    clock.dispose();
  });

  it('anchors to video frames via requestVideoFrameCallback when available', () => {
    const el = fakeMedia({ currentTime: 10, duration: 200, paused: false });
    let cb: ((now: number, meta: { mediaTime: number }) => void) | null = null;
    let cancelled = 0;
    const elWithRvfc = {
      ...el,
      requestVideoFrameCallback(fn: (now: number, meta: { mediaTime: number }) => void): number {
        cb = fn;
        return 7;
      },
      cancelVideoFrameCallback(): void {
        cancelled++;
      },
    };
    const c = clockNow(0);
    const clock = new ElementClock(elWithRvfc, { now: c.now, noInterval: true });
    const events: ClockEvent[] = [];
    clock.subscribe((ev) => events.push(ev));
    expect(cb).not.toBeNull();
    // small drift frame -> anchors to presented frame
    c.advance(40);
    cb!(40, { mediaTime: 10.03 });
    expect(events).toEqual([]);
    expect(clock.positionMs()).toBe(10_030);
    // once a frame callback ran, a new one is scheduled
    expect(cb).not.toBeNull();
    // large unexplained jump in a frame callback -> seek
    cb!(80, { mediaTime: 40 });
    expect(events).toEqual([{ type: 'seek', positionMs: 40_000 }]);
    clock.dispose();
    expect(cancelled).toBeGreaterThanOrEqual(1);
  });
});

describe('ClockManager', () => {
  it('selects the element clock for ytmusic/generic when a valid element exists', () => {
    const el = fakeMedia({ currentTime: 10, duration: 200, paused: false });
    const c = clockNow(0);
    const mgr = new ClockManager({
      platform: 'ytmusic',
      now: c.now,
      findElement: () => el,
      noInterval: true,
      enableDomFallback: false,
    });
    expect(mgr.kind).toBe('element');
    expect(mgr.positionMs()).toBe(10_000);
    expect(mgr.durationMs()).toBe(200_000);
    c.advance(100);
    expect(mgr.positionMs()).toBe(10_100);
    mgr.dispose();
  });

  it('falls back when there is no element and switches to fresh bridge samples', () => {
    const c = clockNow(0);
    const mgr = new ClockManager({
      platform: 'ytmusic',
      now: c.now,
      findElement: () => null,
      startMs: 1000,
      durationMs: 100_000,
      noInterval: true,
      enableDomFallback: false,
    });
    expect(mgr.kind).toBe('fallback');
    const events: ClockEvent[] = [];
    mgr.subscribe((ev) => events.push(ev));
    mgr.pushBridgeSample(
      { positionMs: 5000, durationMs: 100_000, playbackRate: 1, playbackState: 'playing', wallMs: 0 },
      0,
    );
    expect(mgr.kind).toBe('mediasession');
    expect(events).toContainEqual({ type: 'discontinuity' });
    c.advance(100);
    expect(mgr.positionMs()).toBe(5100);
    // after the sample goes stale (> 4000 ms) reselect falls back and carries position over
    c.advance(5000);
    const before = mgr.positionMs();
    mgr.reselect();
    expect(mgr.kind).toBe('fallback');
    expect(Math.abs(mgr.positionMs() - before)).toBeLessThan(2);
    mgr.dispose();
  });

  it('uses the element clock on Spotify when no bridge sample and no DOM clock is available', () => {
    const el = fakeMedia({ currentTime: 20, duration: 180, paused: true });
    const c = clockNow(0);
    const mgr = new ClockManager({
      platform: 'spotify',
      now: c.now,
      findElement: () => el,
      noInterval: true,
      enableDomFallback: false,
    });
    expect(mgr.kind).toBe('element');
    expect(mgr.isPlaying()).toBe(false);
    mgr.dispose();
  });

  it('prefers MediaSession samples on Spotify while fresh', () => {
    const el = fakeMedia({ currentTime: 20, duration: 180, paused: false });
    const c = clockNow(0);
    const mgr = new ClockManager({
      platform: 'spotify',
      now: c.now,
      findElement: () => el,
      noInterval: true,
      enableDomFallback: false,
    });
    expect(mgr.kind).toBe('element');
    mgr.pushBridgeSample(
      { positionMs: 21_000, durationMs: 180_000, playbackRate: 1, playbackState: 'playing', wallMs: 0 },
      0,
    );
    expect(mgr.kind).toBe('mediasession');
    expect(mgr.positionMs()).toBe(21_000);
    // A later paused sample keeps MediaSession selected while fresh...
    c.advance(3500);
    mgr.pushBridgeSample(
      { positionMs: 24_500, durationMs: 180_000, playbackRate: 1, playbackState: 'paused', wallMs: 3500 },
      3500,
    );
    expect(mgr.kind).toBe('mediasession');
    expect(mgr.positionMs()).toBe(24_500);
    // ...but once it goes stale, a paused sample yields to the valid element clock.
    c.advance(3500);
    mgr.reselect();
    expect(mgr.kind).toBe('element');
    mgr.dispose();
  });

  it('falls back to the fallback clock when the element disappears', () => {
    let el: ReturnType<typeof fakeMedia> | null = fakeMedia({ currentTime: 30, duration: 200, paused: false });
    const c = clockNow(0);
    const mgr = new ClockManager({
      platform: 'generic',
      now: c.now,
      findElement: () => el,
      noInterval: true,
      enableDomFallback: false,
    });
    expect(mgr.kind).toBe('element');
    c.advance(1000);
    el.isConnected = false;
    c.advance(1000);
    mgr.reselect();
    expect(mgr.kind).toBe('fallback');
    expect(mgr.positionMs()).toBeGreaterThan(31_000);
    el = null;
    mgr.reselect();
    expect(mgr.kind).toBe('fallback');
    mgr.dispose();
  });

  it('forwards events only from the active clock and stops after dispose', () => {
    const c = clockNow(0);
    const mgr = new ClockManager({
      platform: 'generic',
      now: c.now,
      findElement: () => null,
      noInterval: true,
      enableDomFallback: false,
    });
    const events: ClockEvent[] = [];
    const unsub = mgr.subscribe((ev) => events.push(ev));
    mgr.positionClock.push({ positionMs: 1000, durationMs: 5000, playbackRate: 1, playbackState: 'playing' }, 0);
    // position clock is not active (fallback is) so no event is forwarded
    expect(events).toEqual([]);
    mgr.pushBridgeSample({ positionMs: 1000, durationMs: 5000, playbackRate: 1, playbackState: 'playing' }, 0);
    expect(mgr.kind).toBe('mediasession');
    // first push happened before switch; second push emits seek? state same -> no event, switch emits discontinuity
    expect(events).toEqual([{ type: 'discontinuity' }]);
    unsub();
    mgr.dispose();
    mgr.pushBridgeSample({ positionMs: 9000, durationMs: 5000, playbackRate: 1, playbackState: 'paused' }, 0);
    expect(events).toEqual([{ type: 'discontinuity' }]);
  });
});
