import { describe, expect, it } from 'vitest';
import {
  CACHE_PREFIX,
  DEFAULT_SETTINGS,
  MAX_DEFAULT_OFFSET_MS,
  MIGRATED_KEY,
  NEG_KEY,
  OFFSET_PREFIX,
  SETTINGS_KEY,
  SOURCE_MIGRATION_KEY,
  clearAllOffsets,
  clearOffset,
  getOffset,
  getSettings,
  listOffsets,
  migrateV1,
  offsetKey,
  purgeLegacyLyricsData,
  sanitizeSettings,
  saveSettings,
  setOffset,
} from '../../src/core/storage';
import { memoryArea } from './fakes';

describe('sanitizeSettings', () => {
  it('returns defaults for missing or malformed input', () => {
    expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings('nope')).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({})).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps valid values and forces version 2', () => {
    expect(
      sanitizeSettings({
        version: 99,
        theme: 'vinyl',
        fontSizeScale: 1.25,
        seeThrough: true,
        reducedMotion: 'off',
        hudAutoHideMs: 1200,
        showProgressBar: false,
        showPreview: false,
        defaultOffsetMs: -160,
      }),
    ).toEqual({
      version: 2,
      theme: 'vinyl',
      fontSizeScale: 1.25,
      seeThrough: true,
      reducedMotion: 'off',
      hudAutoHideMs: 1200,
      showProgressBar: false,
      showPreview: false,
      defaultOffsetMs: -160,
    });
  });

  it('defaults the global offset to 0 and drops the removed neteaseEnabled flag', () => {
    expect(DEFAULT_SETTINGS.defaultOffsetMs).toBe(0);
    expect(DEFAULT_SETTINGS.theme).toBe('kinetic');
    expect(sanitizeSettings({}).defaultOffsetMs).toBe(0);
    const legacy = sanitizeSettings({ neteaseEnabled: false }) as unknown as Record<string, unknown>;
    expect('neteaseEnabled' in legacy).toBe(false);
  });

  it('clamps and rounds defaultOffsetMs to ±3000 ms', () => {
    expect(MAX_DEFAULT_OFFSET_MS).toBe(3000);
    expect(sanitizeSettings({ defaultOffsetMs: 9999 }).defaultOffsetMs).toBe(3000);
    expect(sanitizeSettings({ defaultOffsetMs: -9999 }).defaultOffsetMs).toBe(-3000);
    expect(sanitizeSettings({ defaultOffsetMs: 80.6 }).defaultOffsetMs).toBe(81);
    expect(sanitizeSettings({ defaultOffsetMs: -80.4 }).defaultOffsetMs).toBe(-80);
    expect(sanitizeSettings({ defaultOffsetMs: Number.NaN }).defaultOffsetMs).toBe(0);
    expect(sanitizeSettings({ defaultOffsetMs: Infinity }).defaultOffsetMs).toBe(0);
    expect(sanitizeSettings({ defaultOffsetMs: '80' }).defaultOffsetMs).toBe(0);
  });

  it('accepts the new kinetic theme id', () => {
    expect(sanitizeSettings({ theme: 'kinetic' }).theme).toBe('kinetic');
  });

  it('rejects unknown themes and invalid enum values', () => {
    const s = sanitizeSettings({ theme: 'unknown', reducedMotion: 'sometimes', seeThrough: 'yes' });
    expect(s.theme).toBe(DEFAULT_SETTINGS.theme);
    expect(s.reducedMotion).toBe('system');
    expect(s.seeThrough).toBe(DEFAULT_SETTINGS.seeThrough);
  });

  it('clamps the font scale to 0.6..1.6 and rounds to two decimals', () => {
    expect(sanitizeSettings({ fontSizeScale: 0.1 }).fontSizeScale).toBe(0.6);
    expect(sanitizeSettings({ fontSizeScale: 9 }).fontSizeScale).toBe(1.6);
    expect(sanitizeSettings({ fontSizeScale: 1.234 }).fontSizeScale).toBe(1.23);
    expect(sanitizeSettings({ fontSizeScale: Number.NaN }).fontSizeScale).toBe(1);
    expect(sanitizeSettings({ fontSizeScale: '1.4' }).fontSizeScale).toBe(1);
  });

  it('clamps hudAutoHideMs to 0..60000 and rounds', () => {
    expect(sanitizeSettings({ hudAutoHideMs: -5 }).hudAutoHideMs).toBe(0);
    expect(sanitizeSettings({ hudAutoHideMs: 999_999 }).hudAutoHideMs).toBe(60_000);
    expect(sanitizeSettings({ hudAutoHideMs: 3400.6 }).hudAutoHideMs).toBe(3401);
    expect(sanitizeSettings({ hudAutoHideMs: Infinity }).hudAutoHideMs).toBe(3400);
  });
});

describe('getSettings / saveSettings', () => {
  it('reads defaults when nothing is stored', async () => {
    const area = memoryArea();
    expect(await getSettings(area)).toEqual(DEFAULT_SETTINGS);
  });

  it('sanitizes corrupt stored settings', async () => {
    const area = memoryArea({ [SETTINGS_KEY]: { theme: 'nope', fontSizeScale: 99 } });
    const s = await getSettings(area);
    expect(s.theme).toBe('kinetic');
    expect(s.fontSizeScale).toBe(1.6);
  });

  it('merges patches into the current settings and persists them', async () => {
    const area = memoryArea();
    const first = await saveSettings({ theme: 'neon', fontSizeScale: 1.2 }, area);
    expect(first).toEqual({ ...DEFAULT_SETTINGS, theme: 'neon', fontSizeScale: 1.2 });
    expect(area.data[SETTINGS_KEY]).toEqual(first);

    const second = await saveSettings({ showPreview: false }, area);
    expect(second).toEqual({ ...first, showPreview: false });
    expect(await getSettings(area)).toEqual(second);
  });

  it('re-sanitizes patch values before saving', async () => {
    const area = memoryArea();
    const saved = await saveSettings({ fontSizeScale: 5, theme: 'not-real' as never }, area);
    expect(saved.fontSizeScale).toBe(1.6);
    expect(saved.theme).toBe('kinetic');
  });

  it('persists the default offset alongside per-track offsets', async () => {
    const area = memoryArea();
    const saved = await saveSettings({ defaultOffsetMs: 240 }, area);
    expect(saved.defaultOffsetMs).toBe(240);
    expect(await getSettings(area)).toEqual({ ...DEFAULT_SETTINGS, defaultOffsetMs: 240 });
    await setOffset('artist|song', 80, area);
    expect(await getSettings(area)).toMatchObject({ defaultOffsetMs: 240 });
    expect(await getOffset('artist|song', area)).toBe(80);
  });
});

describe('purgeLegacyLyricsData', () => {
  it('removes cached lyrics and negative markers from local and session once', async () => {
    const local = memoryArea({
      [CACHE_PREFIX + 'a|one']: { rawSynced: '[00:01.00]old' },
      [CACHE_PREFIX + 'b|two']: { rawSynced: '[00:02.00]old' },
      [NEG_KEY]: { 'c|three': 5 },
      [SETTINGS_KEY]: { theme: 'neon' },
      [`${OFFSET_PREFIX}a|one`]: 80,
    });
    const session = memoryArea({
      [CACHE_PREFIX + 'a|one']: { rawSynced: '[00:01.00]old' },
      [NEG_KEY]: { 'c|three': 5 },
      'lvx.v2.lastTrack': 'a|one',
    });

    expect(await purgeLegacyLyricsData(local, session)).toBe(true);
    expect(Object.keys(local.data).filter((k) => k.startsWith(CACHE_PREFIX))).toEqual([]);
    expect(Object.keys(session.data).filter((k) => k.startsWith(CACHE_PREFIX))).toEqual([]);
    expect(local.data[NEG_KEY]).toBeUndefined();
    expect(session.data[NEG_KEY]).toBeUndefined();
    // Settings, offsets and unrelated session state are preserved.
    expect(local.data[SETTINGS_KEY]).toEqual({ theme: 'neon' });
    expect(local.data[`${OFFSET_PREFIX}a|one`]).toBe(80);
    expect(session.data['lvx.v2.lastTrack']).toBe('a|one');
    expect(local.data[SOURCE_MIGRATION_KEY]).toBe(true);

    // Second run is a no-op: new caches created after the upgrade are kept.
    local.data[CACHE_PREFIX + 'fresh|song'] = { rawSynced: '[00:03.00]new' };
    expect(await purgeLegacyLyricsData(local, session)).toBe(false);
    expect(local.data[CACHE_PREFIX + 'fresh|song']).toBeDefined();
  });

  it('marks the migration complete even when there is nothing to purge', async () => {
    const local = memoryArea();
    const session = memoryArea();
    expect(await purgeLegacyLyricsData(local, session)).toBe(true);
    expect(local.data[SOURCE_MIGRATION_KEY]).toBe(true);
    expect(await purgeLegacyLyricsData(local, session)).toBe(false);
  });
});

describe('offsets', () => {
  it('builds prefixed keys', () => {
    expect(offsetKey('a|b')).toBe(`${OFFSET_PREFIX}a|b`);
  });

  it('returns 0 when missing and stores rounded values', async () => {
    const area = memoryArea();
    expect(await getOffset('a|b', area)).toBe(0);
    await setOffset('a|b', 80.4, area);
    expect(await getOffset('a|b', area)).toBe(80);
    await setOffset('a|b', -160, area);
    expect(await getOffset('a|b', area)).toBe(-160);
    expect(area.data[`${OFFSET_PREFIX}a|b`]).toBe(-160);
  });

  it('ignores non-numeric stored offsets', async () => {
    const area = memoryArea({ [`${OFFSET_PREFIX}a|b`]: 'lots' });
    expect(await getOffset('a|b', area)).toBe(0);
  });

  it('clears a single offset', async () => {
    const area = memoryArea();
    await setOffset('a|b', 80, area);
    await clearOffset('a|b', area);
    expect(await getOffset('a|b', area)).toBe(0);
    expect(area.data[`${OFFSET_PREFIX}a|b`]).toBeUndefined();
  });

  it('lists offsets sorted by track key and ignores unrelated keys', async () => {
    const area = memoryArea({
      [CACHE_PREFIX + 'z|z']: { rawPlain: 'x' },
      [`${OFFSET_PREFIX}z|last`]: 240,
      [`${OFFSET_PREFIX}a|first`]: -80,
      [`${OFFSET_PREFIX}bad|val`]: 'x',
    });
    expect(await listOffsets(area)).toEqual([
      { trackKey: 'a|first', offsetMs: -80 },
      { trackKey: 'z|last', offsetMs: 240 },
    ]);
  });

  it('clears all offsets but leaves other settings untouched', async () => {
    const area = memoryArea({
      [SETTINGS_KEY]: { theme: 'retro' },
      [`${OFFSET_PREFIX}a|b`]: 80,
      [`${OFFSET_PREFIX}c|d`]: -80,
    });
    await clearAllOffsets(area);
    expect(await listOffsets(area)).toEqual([]);
    expect(area.data[SETTINGS_KEY]).toEqual({ theme: 'retro' });
    // clearing when empty is a no-op
    await expect(clearAllOffsets(area)).resolves.toBeUndefined();
  });
});

describe('migrateV1', () => {
  it('migrates legacy settings and offsets into v2 keys without deleting v1 data', async () => {
    const area = memoryArea({
      lvxTheme: 'synthwave',
      lvxFontScale: 1.2,
      lvxLiteMode: true,
      'lvxOffset:artist|song': 160.4,
      'lvxOffset:': 50,
      'lvxOffset:bad': 'x',
    });
    const migrated = await migrateV1(area);
    expect(migrated).toBe(true);
    expect(area.data[MIGRATED_KEY]).toBe(true);
    expect(await getSettings(area)).toMatchObject({
      theme: 'kinetic', // unknown v1 theme falls back to the v2 default
      fontSizeScale: 1.2,
      seeThrough: true,
    });
    expect(area.data[`${OFFSET_PREFIX}artist|song`]).toBe(160);
    expect(area.data[`${OFFSET_PREFIX}bad`]).toBeUndefined();
    // v1 keys remain available for rollback
    expect(area.data.lvxTheme).toBe('synthwave');
    expect(area.data['lvxOffset:artist|song']).toBe(160.4);
  });

  it('migrates known v1 theme ids and defaults missing settings', async () => {
    const area = memoryArea({ lvxTheme: 'neon' });
    await migrateV1(area);
    const s = await getSettings(area);
    expect(s.theme).toBe('neon');
    expect(s.fontSizeScale).toBe(1);
  });

  it('does not run twice', async () => {
    const area = memoryArea({ lvxTheme: 'neon' });
    expect(await migrateV1(area)).toBe(true);
    const calls = area.setCalls.length;
    expect(await migrateV1(area)).toBe(false);
    expect(area.setCalls.length).toBe(calls);
  });

  it('does not overwrite existing v2 settings or offsets', async () => {
    const area = memoryArea({
      [SETTINGS_KEY]: { theme: 'vinyl' },
      [`${OFFSET_PREFIX}a|b`]: 40,
      lvxTheme: 'neon',
      'lvxOffset:a|b': 240,
    });
    await migrateV1(area);
    expect((await getSettings(area)).theme).toBe('vinyl');
    expect(await getOffset('a|b', area)).toBe(40);
  });
});
