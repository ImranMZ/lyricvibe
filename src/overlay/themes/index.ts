import type { ThemeId } from '../../core/themes';
import { THEME_LIST, THEMES, type ThemeDef } from './tokens';
import { STAGE_CSS } from './stage.css';
import { FLOW_CSS } from './flow.css';
import { KINETIC_CSS } from './kinetic.css';
import { HUD_CSS } from './hud.css';

export { THEMES, THEME_LIST };
export type { ThemeDef };

const FONT_FACES: Array<{ family: string; file: string; weight: string }> = [
  { family: 'lvx-bebas', file: 'bebas-neue.woff2', weight: '400' },
  { family: 'lvx-dm-sans', file: 'dm-sans.woff2', weight: '100 900' },
  { family: 'lvx-syne', file: 'syne.woff2', weight: '400 800' },
  { family: 'lvx-unbounded', file: 'unbounded.woff2', weight: '200 900' },
  { family: 'lvx-orbitron', file: 'orbitron.woff2', weight: '400 900' },
  { family: 'lvx-playfair', file: 'playfair-display.woff2', weight: '400 900' },
  // RTL script fallback (Urdu/Arabic/Persian): Noto Nastaliq Urdu, weight 700, bundled locally.
  { family: 'lvx-nastaliq', file: 'noto-nastaliq-urdu.woff2', weight: '700' },
];

export function getTheme(id: string): ThemeDef {
  return (THEMES as Record<string, ThemeDef | undefined>)[id] ?? THEMES[THEME_LIST[0].id];
}

export function themeKeys(): ThemeId[] {
  return THEME_LIST.map((t) => t.id);
}

function fontFaceCss(): string {
  const base = typeof chrome !== 'undefined' && chrome.runtime?.getURL ? chrome.runtime.getURL('fonts/') : 'fonts/';
  return FONT_FACES.map(
    (f) =>
      `@font-face{font-family:'${f.family}';src:url('${base}${f.file}') format('woff2');font-weight:${f.weight};font-style:normal;font-display:swap;}`,
  ).join('\n');
}

/** Load bundled fonts through the FontFace API surface used by canvas measurement. */
export async function preloadThemeFonts(theme: ThemeDef): Promise<void> {
  try {
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (!fonts || typeof fonts.load !== 'function') return;
    const family = /'([^']+)'/.exec(theme.tokens['--lvx-font'] ?? '')?.[1];
    const rtlFamily = /'([^']+)'/.exec(theme.tokens['--lvx-font-rtl'] ?? '')?.[1];
    const loads: Promise<unknown>[] = [];
    if (family && family.startsWith('lvx-')) loads.push(fonts.load(`700 48px '${family}'`, 'Kinetic Lyrics'));
    if (rtlFamily && rtlFamily.startsWith('lvx-')) loads.push(fonts.load(`700 48px '${rtlFamily}'`, 'Kinetic Lyrics'));
    await Promise.all(loads);
    await fonts.ready;
  } catch {
    // fonts.load failures only affect measurement precision
  }
}

export function buildOverlayCss(): string {
  return [fontFaceCss(), STAGE_CSS, FLOW_CSS, KINETIC_CSS, HUD_CSS].join('\n');
}
