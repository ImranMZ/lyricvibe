/** Shared theme identifiers (kept free of DOM/UI code so core and background can use them). */
export const THEME_IDS = [
  'kinetic',
  'samay',
  'flow',
  'hype',
  'soft',
  'neon',
  'clean',
  'retro',
  'glass',
  'fire',
  'elegant',
  'aurora',
  'matrix',
  'vinyl',
  'cosmic',
] as const;

export type ThemeId = (typeof THEME_IDS)[number];

export const DEFAULT_THEME: ThemeId = 'kinetic';

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value);
}

export function nextThemeId(current: string, direction = 1): ThemeId {
  const idx = (THEME_IDS as readonly string[]).indexOf(current);
  const start = idx < 0 ? 0 : idx;
  const len = THEME_IDS.length;
  return THEME_IDS[(((start + direction) % len) + len) % len];
}
