import { describe, expect, it, vi } from 'vitest';
import {
  parseBridgeMessage,
  subscribeBridgeSamples,
  toPositionSample,
  type BridgeMessage,
} from '../../src/overlay/bridgeBus';

function envelope(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    __lvx: true,
    v: 1,
    kind: 'media-session',
    seq: 1,
    wallMs: 1000,
    metadata: {
      title: 'Song',
      artist: 'Artist',
      album: 'Album',
      artwork: 'https://art.example/cover.jpg',
    },
    playbackState: 'playing',
    hasPosition: true,
    positionMs: 3000,
    durationMs: 200_000,
    playbackRate: 1.25,
    ...overrides,
  };
}

type Listener = (event: MessageEvent) => void;

function makeFakeWindow() {
  const listeners = new Map<string, Set<Listener>>();
  const win = {
    addEventListener(type: string, listener: Listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener(type: string, listener: Listener) {
      listeners.get(type)?.delete(listener);
    },
  } as unknown as Window;
  return {
    win,
    listenerCount(type = 'message'): number {
      return listeners.get(type)?.size ?? 0;
    },
    fire(data: unknown, source: unknown = null): void {
      const event = { data, source } as unknown as MessageEvent;
      for (const listener of Array.from(listeners.get('message') ?? [])) listener(event);
    },
  };
}

describe('parseBridgeMessage', () => {
  it('normalizes a valid media-session envelope', () => {
    const msg = parseBridgeMessage(envelope({ seq: 5.9 }));
    expect(msg).toEqual({
      kind: 'media-session',
      seq: 5,
      wallMs: 1000,
      metadata: {
        title: 'Song',
        artist: 'Artist',
        album: 'Album',
        artwork: 'https://art.example/cover.jpg',
      },
      playbackState: 'playing',
      hasPosition: true,
      positionMs: 3000,
      durationMs: 200_000,
      playbackRate: 1.25,
    });
  });

  it('accepts paused and none playback states', () => {
    for (const state of ['none', 'paused', 'playing']) {
      expect(parseBridgeMessage(envelope({ playbackState: state }))?.playbackState).toBe(state);
    }
  });

  it('rejects malformed envelopes and unsupported versions/kinds', () => {
    const invalid: unknown[] = [
      null,
      undefined,
      'message',
      42,
      [],
      envelope({ __lvx: false }),
      envelope({ __lvx: 'true' }),
      envelope({ v: 2 }),
      envelope({ kind: 'other' }),
      envelope({ seq: '1' }),
      envelope({ seq: Number.NaN }),
      envelope({ seq: Infinity }),
      envelope({ wallMs: '1000' }),
      envelope({ wallMs: null }),
      envelope({ metadata: null }),
      envelope({ metadata: [] }),
      envelope({ playbackState: 'buffering' }),
      envelope({ playbackState: undefined }),
    ];
    for (const item of invalid) {
      expect(parseBridgeMessage(item)).toBeNull();
    }
  });

  it('sanitizes metadata strings and truncates long fields', () => {
    const msg = parseBridgeMessage(
      envelope({
        metadata: {
          title: 'x'.repeat(600),
          artist: 42,
          album: null,
          artwork: { url: 'nope' },
        },
      }),
    );
    expect(msg?.metadata.title).toHaveLength(500);
    expect(msg?.metadata.title).toBe('x'.repeat(500));
    expect(msg?.metadata.artist).toBe('');
    expect(msg?.metadata.album).toBe('');
    expect(msg?.metadata.artwork).toBe('');
    expect(parseBridgeMessage(envelope({ metadata: {} }))?.metadata).toEqual({
      title: '',
      artist: '',
      album: '',
      artwork: '',
    });
  });

  it('defaults invalid duration and rate values when a position is present', () => {
    const msg = parseBridgeMessage(
      envelope({
        positionMs: 0,
        durationMs: undefined,
        playbackRate: 0,
      }),
    );
    expect(msg).toMatchObject({ hasPosition: true, positionMs: 0, durationMs: 0, playbackRate: 1 });

    const negativeRate = parseBridgeMessage(
      envelope({ durationMs: -5, playbackRate: -2 }),
    );
    expect(negativeRate).toMatchObject({ hasPosition: true, durationMs: 0, playbackRate: 1 });

    const nanValues = parseBridgeMessage(
      envelope({ durationMs: Number.NaN, playbackRate: Number.POSITIVE_INFINITY }),
    );
    expect(nanValues).toMatchObject({ hasPosition: true, durationMs: 0, playbackRate: 1 });
  });

  it('omits position fields when hasPosition is false or the position is unusable', () => {
    for (const patch of [
      { hasPosition: false },
      { hasPosition: 'true' },
      { hasPosition: undefined },
      { positionMs: -1 },
      { positionMs: Number.NaN },
      { positionMs: '3000' },
      { positionMs: undefined },
    ]) {
      const msg = parseBridgeMessage(envelope(patch));
      expect(msg).not.toBeNull();
      expect(msg!.hasPosition).toBe(false);
      expect(msg!.positionMs).toBeUndefined();
      expect(msg!.durationMs).toBeUndefined();
      expect(msg!.playbackRate).toBeUndefined();
    }
  });
});

describe('toPositionSample', () => {
  it('converts positioned messages into clock samples', () => {
    const msg = parseBridgeMessage(envelope())!;
    expect(toPositionSample(msg)).toEqual({
      positionMs: 3000,
      durationMs: 200_000,
      playbackRate: 1.25,
      playbackState: 'playing',
      wallMs: 1000,
    });
  });

  it('returns null when the message carries no position', () => {
    expect(toPositionSample(parseBridgeMessage(envelope({ hasPosition: false }))!)).toBeNull();
    expect(toPositionSample(parseBridgeMessage(envelope({ positionMs: -10 }))!)).toBeNull();
  });

  it('fills defaults for minimal positioned messages', () => {
    const msg = parseBridgeMessage(
      envelope({ playbackState: 'paused', positionMs: 0, durationMs: undefined, playbackRate: undefined }),
    )!;
    expect(toPositionSample(msg)).toEqual({
      positionMs: 0,
      durationMs: 0,
      playbackRate: 1,
      playbackState: 'paused',
      wallMs: 1000,
    });
  });
});

describe('subscribeBridgeSamples', () => {
  it('delivers strictly increasing sequence numbers and ignores duplicates/out-of-order messages', () => {
    const fw = makeFakeWindow();
    const cb = vi.fn<(msg: BridgeMessage) => void>();
    const unsubscribe = subscribeBridgeSamples(cb, fw.win);
    expect(fw.listenerCount()).toBe(1);

    fw.fire(envelope({ seq: 1, playbackState: 'paused' }));
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb.mock.calls[0][0]).toMatchObject({ seq: 1, playbackState: 'paused' });

    fw.fire(envelope({ seq: 1 }));
    fw.fire(envelope({ seq: 0 }));
    expect(cb).toHaveBeenCalledTimes(1);

    // Invalid envelopes neither invoke the callback nor advance the sequence guard.
    fw.fire(envelope({ seq: 99, __lvx: false }));
    fw.fire('not a message');
    fw.fire(envelope({ seq: 2 }));
    expect(cb).toHaveBeenCalledTimes(2);
    expect(cb.mock.calls[1][0].seq).toBe(2);

    fw.fire(envelope({ seq: 2 }));
    expect(cb).toHaveBeenCalledTimes(2);

    unsubscribe();
    expect(fw.listenerCount()).toBe(0);
    fw.fire(envelope({ seq: 3 }));
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it('accepts messages from the target window or a null source and rejects foreign sources', () => {
    const fw = makeFakeWindow();
    const cb = vi.fn<(msg: BridgeMessage) => void>();
    const unsubscribe = subscribeBridgeSamples(cb, fw.win);

    fw.fire(envelope({ seq: 1 }), { foreign: true });
    expect(cb).not.toHaveBeenCalled();

    fw.fire(envelope({ seq: 1 }), fw.win);
    expect(cb).toHaveBeenCalledTimes(1);

    fw.fire(envelope({ seq: 2 }), null);
    expect(cb).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it('keeps pumping messages when a callback throws', () => {
    const fw = makeFakeWindow();
    const cb = vi.fn<(msg: BridgeMessage) => void>(() => {
      throw new Error('listener failure');
    });
    const unsubscribe = subscribeBridgeSamples(cb, fw.win);
    fw.fire(envelope({ seq: 1 }));
    fw.fire(envelope({ seq: 2 }));
    expect(cb).toHaveBeenCalledTimes(2);
    expect(cb.mock.calls.map(([msg]) => msg.seq)).toEqual([1, 2]);
    unsubscribe();
  });

  it('supports multiple independent subscribers', () => {
    const fw = makeFakeWindow();
    const a = vi.fn<(msg: BridgeMessage) => void>();
    const b = vi.fn<(msg: BridgeMessage) => void>();
    const unsubA = subscribeBridgeSamples(a, fw.win);
    const unsubB = subscribeBridgeSamples(b, fw.win);
    expect(fw.listenerCount()).toBe(2);
    fw.fire(envelope({ seq: 10 }));
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    unsubA();
    unsubB();
    expect(fw.listenerCount()).toBe(0);
  });
});
