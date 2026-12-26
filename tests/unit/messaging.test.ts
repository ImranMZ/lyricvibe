import { describe, expect, it } from 'vitest';
import {
  isBgToOverlay,
  isOverlayToBg,
  isPopupRequest,
  isPopupResponse,
  isRecord,
  parseOverlayToBg,
} from '../../src/core/messaging';
import { THEME_IDS } from '../../src/core/themes';

const hints = {
  url: 'https://example.com/song',
  host: 'example.com',
  pageTitle: 'Artist - Title',
  title: 'Title',
  artist: 'Artist',
  album: '',
  durationMs: 1000,
  currentTimeMs: 0,
  artworkUrl: '',
  source: 'dom',
  trackKey: 'artist|title',
};

describe('isRecord', () => {
  it('accepts plain objects only', () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord([])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isRecord('x')).toBe(false);
  });
});

describe('isOverlayToBg', () => {
  it('accepts ready and track-changed messages with hints objects', () => {
    expect(isOverlayToBg({ type: 'lvx:overlay:ready', hints })).toBe(true);
    expect(isOverlayToBg({ type: 'lvx:track-changed', hints, reason: 'dom' })).toBe(true);
    expect(isOverlayToBg({ type: 'lvx:overlay:ready' })).toBe(false);
    expect(isOverlayToBg({ type: 'lvx:track-changed', hints: 'nope' })).toBe(false);
  });

  it('accepts seek, stopped and retry messages', () => {
    expect(isOverlayToBg({ type: 'lvx:seek', trackKey: 'a|b', positionMs: 123 })).toBe(true);
    expect(isOverlayToBg({ type: 'lvx:seek', trackKey: 'a|b', positionMs: Infinity })).toBe(false);
    expect(isOverlayToBg({ type: 'lvx:seek', trackKey: 5, positionMs: 1 })).toBe(false);
    expect(isOverlayToBg({ type: 'lvx:stopped', manual: true })).toBe(true);
    expect(isOverlayToBg({ type: 'lvx:stopped', manual: 'yes' })).toBe(false);
    expect(isOverlayToBg({ type: 'lvx:retry' })).toBe(true);
    expect(isOverlayToBg({ type: 'lvx:retry', hints })).toBe(true);
    expect(isOverlayToBg({ type: 'lvx:retry', hints: 5 })).toBe(false);
  });

  it('rejects unknown or malformed messages', () => {
    expect(isOverlayToBg(null)).toBe(false);
    expect(isOverlayToBg({})).toBe(false);
    expect(isOverlayToBg({ type: 'lvx:unknown' })).toBe(false);
    expect(isOverlayToBg({ type: 5 })).toBe(false);
  });
});

describe('parseOverlayToBg', () => {
  it('sanitizes hints for ready messages', () => {
    const parsed = parseOverlayToBg({
      type: 'lvx:overlay:ready',
      hints: { title: '  Song  ', artist: 42, extra: 'ignored' },
    });
    expect(parsed).not.toBeNull();
    expect(parsed!.type).toBe('lvx:overlay:ready');
    if (parsed!.type === 'lvx:overlay:ready') {
      expect(parsed!.hints.title).toBe('Song');
      expect(parsed!.hints.artist).toBe('');
      expect((parsed!.hints as unknown as Record<string, unknown>).extra).toBeUndefined();
    }
  });

  it('falls back to "dom" for unknown track-change reasons and keeps valid ones', () => {
    const bad = parseOverlayToBg({ type: 'lvx:track-changed', hints, reason: 'bogus' });
    expect(bad).toMatchObject({ type: 'lvx:track-changed', reason: 'dom' });
    for (const reason of ['metadata', 'media', 'url', 'user']) {
      expect(parseOverlayToBg({ type: 'lvx:track-changed', hints, reason })).toMatchObject({ reason });
    }
  });

  it('preserves optional retry hints and passes other message types through', () => {
    expect(parseOverlayToBg({ type: 'lvx:retry' })).toEqual({ type: 'lvx:retry' });
    const withHints = parseOverlayToBg({ type: 'lvx:retry', hints: { title: 'Song' } });
    expect(withHints).toMatchObject({ type: 'lvx:retry', hints: { title: 'Song' } });
    const seek = { type: 'lvx:seek', trackKey: 'a|b', positionMs: 10 };
    expect(parseOverlayToBg(seek)).toEqual(seek);
  });

  it('returns null for invalid messages', () => {
    expect(parseOverlayToBg({ type: 'lvx:overlay:ready' })).toBeNull();
    expect(parseOverlayToBg('nope')).toBeNull();
  });
});

describe('isBgToOverlay', () => {
  it('validates status, lyrics, error and stop messages', () => {
    expect(isBgToOverlay({ type: 'lvx:status', text: 'Loading', kind: 'info' })).toBe(true);
    expect(isBgToOverlay({ type: 'lvx:status', text: 'x', kind: 'bad' })).toBe(false);

    expect(isBgToOverlay({ type: 'lvx:lyrics', requestId: 1, payload: { track: {} } })).toBe(true);
    expect(isBgToOverlay({ type: 'lvx:lyrics', requestId: 1, payload: {} })).toBe(false);
    expect(isBgToOverlay({ type: 'lvx:lyrics', requestId: '1', payload: { track: {} } })).toBe(false);

    expect(
      isBgToOverlay({
        type: 'lvx:error',
        requestId: 2,
        kind: 'not-found',
        text: 'No lyrics',
        canRetry: false,
      }),
    ).toBe(true);
    expect(
      isBgToOverlay({ type: 'lvx:error', requestId: 2, kind: 'generic', text: 'x', canRetry: 'no' }),
    ).toBe(false);

    expect(isBgToOverlay({ type: 'lvx:stop' })).toBe(true);
    expect(isBgToOverlay({ type: 'lvx:nope' })).toBe(false);
    expect(isBgToOverlay(undefined)).toBe(false);
  });
});

describe('isPopupRequest', () => {
  it('validates tab-scoped popup messages', () => {
    for (const type of ['lvx:popup:state', 'lvx:popup:toggle', 'lvx:popup:sync-now', 'lvx:popup:retry']) {
      expect(isPopupRequest({ type, tabId: 7 })).toBe(true);
      expect(isPopupRequest({ type, tabId: '7' })).toBe(false);
      expect(isPopupRequest({ type })).toBe(false);
    }
    expect(isPopupRequest({ type: 'lvx:popup:nudge', tabId: 1, deltaMs: 80 })).toBe(true);
    expect(isPopupRequest({ type: 'lvx:popup:nudge', tabId: 1, deltaMs: -80 })).toBe(true);
    expect(isPopupRequest({ type: 'lvx:popup:nudge', tabId: 1, deltaMs: '80' })).toBe(false);
  });

  it('accepts only known theme ids for set-theme', () => {
    for (const theme of THEME_IDS) {
      expect(isPopupRequest({ type: 'lvx:popup:set-theme', tabId: 3, theme })).toBe(true);
    }
    expect(isPopupRequest({ type: 'lvx:popup:set-theme', tabId: 3, theme: 'bogus' })).toBe(false);
    expect(isPopupRequest({ type: 'lvx:popup:set-theme', tabId: 3 })).toBe(false);
  });

  it('validates settings/cache/offset RPC messages', () => {
    expect(isPopupRequest({ type: 'lvx:open-options' })).toBe(true);
    expect(isPopupRequest({ type: 'lvx:open-options', section: 'cache' })).toBe(true);
    expect(isPopupRequest({ type: 'lvx:open-options', section: 5 })).toBe(false);

    for (const type of ['lvx:cache:list', 'lvx:cache:clear', 'lvx:offsets:list', 'lvx:offsets:clear-all']) {
      expect(isPopupRequest({ type })).toBe(true);
    }
    expect(isPopupRequest({ type: 'lvx:cache:delete', trackKey: 'a|b' })).toBe(true);
    expect(isPopupRequest({ type: 'lvx:cache:delete', trackKey: '' })).toBe(false);
    expect(isPopupRequest({ type: 'lvx:cache:delete' })).toBe(false);
    expect(isPopupRequest({ type: 'lvx:offsets:reset', trackKey: 'a|b' })).toBe(true);
    expect(isPopupRequest({ type: 'lvx:offsets:reset', trackKey: 12 })).toBe(false);
    expect(isPopupRequest({ type: 'lvx:cache:nuke' })).toBe(false);
    expect(isPopupRequest(null)).toBe(false);
  });
});

describe('isPopupResponse', () => {
  it('requires an object with a boolean ok', () => {
    expect(isPopupResponse({ ok: true })).toBe(true);
    expect(isPopupResponse({ ok: false, error: 'x' })).toBe(true);
    expect(isPopupResponse({ ok: 'yes' })).toBe(false);
    expect(isPopupResponse([])).toBe(false);
    expect(isPopupResponse(null)).toBe(false);
  });
});
