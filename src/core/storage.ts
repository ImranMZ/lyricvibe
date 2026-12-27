import { DEFAULT_THEME, isThemeId, type ThemeId } from './themes';

export const SETTINGS_KEY = 'lvx.v2.settings';
export const OFFSET_PREFIX = 'lvx.v2.offset.';
export const CACHE_PREFIX = 'lvx.v2.cache.';
export const NEG_KEY = 'lvx.v2.neg';
export const MIGRATED_KEY = 'lvx.v2.migrated';
export const SOURCE_MIGRATION_KEY = 'lvx.v2.sourceMigration';
export const TEST_LYRICS_KEY = 'lvx.v2.testLyrics';

/** Allowed range for the global default lyric offset (ms). */
export const MAX_DEFAULT_OFFSET_MS = 3000;

export type ReducedMotionPref = 'system' | 'on' | 'off';

export interface Settings {
  version: 2;
  theme: ThemeId;
  fontSizeScale: number;
  seeThrough: boolean;
  reducedMotion: ReducedMotionPref;
  hudAutoHideMs: number;
  showProgressBar: boolean;
  showPreview: boolean;
  /**
   * Global lyric offset in ms added to every track's timestamps (positive = later, negative =
   * earlier). Per-track offsets are added on top; both default to 0.
   */
  defaultOffsetMs: number;
}

export const DEFAULT_SETTINGS: Settings = {
  version: 2,
  theme: DEFAULT_THEME,
  fontSizeScale: 1,
  seeThrough: false,
  reducedMotion: 'system',
  hudAutoHideMs: 3400,
  showProgressBar: true,
  showPreview: true,
  defaultOffsetMs: 0,
};

export interface StorageAreaLike {
  get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function sanitizeSettings(input: unknown): Settings {
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  const scale =
    typeof src.fontSizeScale === 'number' && Number.isFinite(src.fontSizeScale)
      ? clamp(Math.round(src.fontSizeScale * 100) / 100, 0.6, 1.6)
      : d.fontSizeScale;
  const hud =
    typeof src.hudAutoHideMs === 'number' && Number.isFinite(src.hudAutoHideMs)
      ? clamp(Math.round(src.hudAutoHideMs), 0, 60000)
      : d.hudAutoHideMs;
  const defaultOffsetMs =
    typeof src.defaultOffsetMs === 'number' && Number.isFinite(src.defaultOffsetMs)
      ? clamp(Math.round(src.defaultOffsetMs), -MAX_DEFAULT_OFFSET_MS, MAX_DEFAULT_OFFSET_MS)
      : d.defaultOffsetMs;
  return {
    version: 2,
    theme: isThemeId(src.theme) ? src.theme : d.theme,
    fontSizeScale: scale,
    seeThrough: typeof src.seeThrough === 'boolean' ? src.seeThrough : d.seeThrough,
    reducedMotion:
      src.reducedMotion === 'on' || src.reducedMotion === 'off' || src.reducedMotion === 'system'
        ? src.reducedMotion
        : d.reducedMotion,
    hudAutoHideMs: hud,
    showProgressBar: typeof src.showProgressBar === 'boolean' ? src.showProgressBar : d.showProgressBar,
    showPreview: typeof src.showPreview === 'boolean' ? src.showPreview : d.showPreview,
    defaultOffsetMs,
  };
}

export function defaultLocalArea(): StorageAreaLike {
  return chrome.storage.local as unknown as StorageAreaLike;
}

export function defaultSessionArea(): StorageAreaLike {
  return chrome.storage.session as unknown as StorageAreaLike;
}

export async function getSettings(area: StorageAreaLike = defaultLocalArea()): Promise<Settings> {
  const all = await area.get(SETTINGS_KEY);
  return sanitizeSettings(all[SETTINGS_KEY]);
}

export async function saveSettings(
  patch: Partial<Settings>,
  area: StorageAreaLike = defaultLocalArea(),
): Promise<Settings> {
  const all = await area.get(SETTINGS_KEY);
  const current = sanitizeSettings(all[SETTINGS_KEY]);
  const next = sanitizeSettings({ ...current, ...patch, version: 2 });
  await area.set({ [SETTINGS_KEY]: next });
  return next;
}

/** Subscribe to settings changes in chrome.storage.local (fires in every extension context). */
export function onSettingsChanged(cb: (settings: Settings) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
    if (areaName !== 'local' || !changes[SETTINGS_KEY]) return;
    cb(sanitizeSettings(changes[SETTINGS_KEY].newValue));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

export function offsetKey(trackKey: string): string {
  return OFFSET_PREFIX + trackKey;
}

export async function getOffset(trackKey: string, area: StorageAreaLike = defaultLocalArea()): Promise<number> {
  const key = offsetKey(trackKey);
  const all = await area.get(key);
  const v = all[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

export async function setOffset(
  trackKey: string,
  ms: number,
  area: StorageAreaLike = defaultLocalArea(),
): Promise<void> {
  await area.set({ [offsetKey(trackKey)]: Math.round(ms) });
}

export async function clearOffset(trackKey: string, area: StorageAreaLike = defaultLocalArea()): Promise<void> {
  await area.remove(offsetKey(trackKey));
}

export interface OffsetEntry {
  trackKey: string;
  offsetMs: number;
}

export async function listOffsets(area: StorageAreaLike = defaultLocalArea()): Promise<OffsetEntry[]> {
  const all = await area.get(null);
  const out: OffsetEntry[] = [];
  for (const [k, v] of Object.entries(all)) {
    if (k.startsWith(OFFSET_PREFIX) && typeof v === 'number' && Number.isFinite(v)) {
      out.push({ trackKey: k.slice(OFFSET_PREFIX.length), offsetMs: v });
    }
  }
  out.sort((a, b) => a.trackKey.localeCompare(b.trackKey));
  return out;
}

export async function clearAllOffsets(area: StorageAreaLike = defaultLocalArea()): Promise<void> {
  const entries = await listOffsets(area);
  if (entries.length > 0) await area.remove(entries.map((e) => offsetKey(e.trackKey)));
}

/**
 * One-time cleanup after switching lyrics to NetEase only: cached lyrics (which may have come from
 * the removed LRCLIB / lyrics.ovh providers, or from a NetEase lookup before YRC word timing) and
 * negative misses are dropped from both local and session storage. Keyed by
 * `SOURCE_MIGRATION_KEY` so it runs once per browser profile.
 */
export async function purgeLegacyLyricsData(
  local: StorageAreaLike = defaultLocalArea(),
  session: StorageAreaLike = defaultSessionArea(),
): Promise<boolean> {
  const flag = await local.get(SOURCE_MIGRATION_KEY);
  if (flag[SOURCE_MIGRATION_KEY]) return false;
  for (const area of [local, session]) {
    try {
      const all = await area.get(null);
      const keys = Object.keys(all).filter((k) => k.startsWith(CACHE_PREFIX) || k === NEG_KEY);
      if (keys.length > 0) await area.remove(keys);
    } catch {
      // best-effort per area
    }
  }
  await local.set({ [SOURCE_MIGRATION_KEY]: true });
  return true;
}

/**
 * One-shot best-effort migration from v1 keys (`lvxTheme`, `lvxFontScale`, `lvxLiteMode`,
 * `lvxOffset:*`). Never deletes v1 data.
 */
export async function migrateV1(area: StorageAreaLike = defaultLocalArea()): Promise<boolean> {
  const all = await area.get(null);
  if (all[MIGRATED_KEY]) return false;
  const patch: Record<string, unknown> = {};
  if (all[SETTINGS_KEY] === undefined) {
    const legacy: Record<string, unknown> = {};
    if (typeof all.lvxTheme === 'string') legacy.theme = all.lvxTheme;
    if (typeof all.lvxFontScale === 'number') legacy.fontSizeScale = all.lvxFontScale;
    if (typeof all.lvxLiteMode === 'boolean') legacy.seeThrough = all.lvxLiteMode;
    patch[SETTINGS_KEY] = sanitizeSettings(legacy);
  }
  for (const [k, v] of Object.entries(all)) {
    if (k.startsWith('lvxOffset:') && typeof v === 'number' && Number.isFinite(v)) {
      const suffix = k.slice('lvxOffset:'.length).trim();
      if (!suffix) continue;
      const target = OFFSET_PREFIX + suffix;
      if (all[target] === undefined) patch[target] = Math.round(v);
    }
  }
  patch[MIGRATED_KEY] = true;
  await area.set(patch);
  return true;
}
