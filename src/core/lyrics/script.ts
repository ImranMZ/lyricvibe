/**
 * Script direction detection for lyric text.
 *
 * Urdu, Arabic, Persian, Hebrew, Syriac, Thaana, NKo and the Arabic presentation forms are written
 * right-to-left. We count strong directional letters (ignoring digits, punctuation and neutral
 * characters); the script with more letters wins, and a tie is decided by the first strong letter.
 * Lines with no strong letters (numbers, symbols) default to left-to-right.
 */
export type TextDir = 'ltr' | 'rtl';

const RTL_CHAR =
  /[\u0590-\u05FF\u0600-\u06FF\u0700-\u074F\u0750-\u077F\u0780-\u07BF\u07C0-\u07FF\u0800-\u083F\u0840-\u085F\u08A0-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const LETTER_RE = /\p{L}/u;

export function detectDir(text: string): TextDir {
  if (!text) return 'ltr';
  let rtl = 0;
  let ltr = 0;
  let firstStrong: TextDir | null = null;
  for (const ch of text) {
    if (RTL_CHAR.test(ch)) {
      rtl++;
      if (!firstStrong) firstStrong = 'rtl';
    } else if (LETTER_RE.test(ch)) {
      ltr++;
      if (!firstStrong) firstStrong = 'ltr';
    }
  }
  if (rtl > ltr) return 'rtl';
  if (ltr > rtl) return 'ltr';
  return firstStrong ?? 'ltr';
}

export function isRtlText(text: string): boolean {
  return detectDir(text) === 'rtl';
}
