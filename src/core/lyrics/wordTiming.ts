import type { RawWord, WordToken } from './model';
import { cleanLyricText } from './lrc';

const CJK_RE = /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/;
const WORD_LIKE_RE = /[\p{L}\p{N}]/u;

/**
 * Arabic-script base letters (Arabic, Persian, Urdu and presentation forms). Diacritics (harakat),
 * Koranic annotation marks and the tatweel elongation character are deliberately excluded so each
 * written letter is counted once. Urdu/Arabic is written with abjad-style letter counts rather than
 * Latin vowel groups.
 */
const ARABIC_LETTER_RE =
  /[\u0620-\u063F\u0641-\u064A\u066E-\u066F\u0671-\u06D3\u06D5\u06EE-\u06EF\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFC]/;
// Deliberately matches combining marks/tatweel/Quranic annotations so they are not counted as letters.
// eslint-disable-next-line no-misleading-character-class
const ARABIC_IGNORED_RE = /[\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06ED]/;

/** Timing model: each word costs a base plus a per-syllable amount (roughly sung speech). */
const WORD_BASE_MS = 300;
const SYLLABLE_MS = 230;
/** Upper bound for a single word's estimated duration when no gap bounds it. */
const MAX_ESTIMATED_WORD_MS = 2400;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Rough syllable estimate: CJK chars count 1 each, Arabic-script letters count 1 each, Latin vowel groups. */
export function estimateSyllables(raw: string): number {
  const word = raw.replace(/[^\p{L}\p{N}']/gu, '').toLowerCase();
  if (!word) return 0;
  let cjk = 0;
  let arabic = 0;
  let latin = '';
  for (const ch of word) {
    if (CJK_RE.test(ch)) cjk++;
    else if (ARABIC_IGNORED_RE.test(ch)) continue;
    else if (ARABIC_LETTER_RE.test(ch)) arabic++;
    else latin += ch;
  }
  let syllables = cjk + arabic;
  if (latin) {
    // Fold Latin diacritics only after separating CJK (NFD would split Hangul syllables).
    latin = latin.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const groups = latin.match(/[aeiouy]+/g);
    let count = groups ? groups.length : 0;
    if (latin.length > 2 && /[^aeiouy]e$/.test(latin) && count > 1) count--;
    if (count === 0) count = 1;
    syllables += count;
  }
  return Math.max(1, syllables);
}

/** Natural sung duration estimate for one word (ms). */
function estimateWordMs(syllables: number): number {
  return clamp(WORD_BASE_MS + syllables * SYLLABLE_MS, WORD_BASE_MS, MAX_ESTIMATED_WORD_MS);
}

/**
 * Split a lyric line into word-like tokens. Punctuation stays attached to its neighbouring word so
 * nothing visible is lost when tokens are rendered separately.
 */
export function tokenizeWords(text: string): string[] {
  const clean = cleanLyricText(text);
  if (!clean) return [];
  const SegmenterCtor = (Intl as unknown as { Segmenter?: new (locale?: string, opts?: object) => any })
    .Segmenter;
  if (SegmenterCtor) {
    try {
      const segmenter = new SegmenterCtor(undefined, { granularity: 'word' });
      const segments = Array.from(segmenter.segment(clean)) as Array<{ segment: string; isWordLike?: boolean }>;
      type Unit = { text: string; spaceBefore: boolean };
      const units: Unit[] = [];
      let pendingSpace = false;
      for (const seg of segments) {
        const s = seg.segment;
        if (!s) continue;
        if (/^\s+$/.test(s)) {
          pendingSpace = true;
          continue;
        }
        const wordLike = seg.isWordLike ?? WORD_LIKE_RE.test(s);
        if (wordLike && CJK_RE.test(s) && s.length > 1) {
          // Animate CJK by character.
          for (const ch of Array.from(s)) {
            units.push({ text: ch, spaceBefore: pendingSpace });
            pendingSpace = false;
          }
        } else {
          units.push({ text: s, spaceBefore: pendingSpace });
          pendingSpace = false;
        }
      }
      const tokens: string[] = [];
      for (const u of units) {
        const isWord = WORD_LIKE_RE.test(u.text);
        const prev = tokens.length > 0 ? tokens[tokens.length - 1] : '';
        const prevLast = prev.slice(-1);
        const merge =
          tokens.length > 0 &&
          (!isWord || (!u.spaceBefore && prevLast !== '' && !WORD_LIKE_RE.test(prevLast)));
        if (merge) tokens[tokens.length - 1] = prev + u.text;
        else tokens.push(u.text);
      }
      if (tokens.length > 0) return tokens;
    } catch {
      // fall through to whitespace tokenizer
    }
  }
  return clean.split(/\s+/).filter(Boolean);
}

export interface WordTimingParams {
  text: string;
  startMs: number;
  endMs: number;
  explicit?: RawWord[];
}

/**
 * Build per-word timings for a line.
 * - If `explicit` enhanced-LRC words are present, their timestamps are used (clamped to the line).
 *   A word's own `durationMs` (from NetEase YRC) sets its end; otherwise the end is the next word's
 *   start. The final explicit word ends at its `durationMs`, or at a syllable-based estimate.
 * - Otherwise word timings are distributed across the line's natural singing duration estimated
 *   from word count and syllables (base + per-syllable), capped at the available gap. Words do not
 *   stretch across long silences between lines; the line simply clears shortly after the last word.
 */
export function buildWordTimings(params: WordTimingParams): WordToken[] {
  const startMs = Math.max(0, params.startMs);
  const endMs = Math.max(startMs, params.endMs);
  const available = endMs - startMs;

  if (params.explicit && params.explicit.length > 0) {
    const raw = params.explicit
      .map((w) => ({
        text: cleanLyricText(w.text),
        timeMs: w.timeMs,
        durationMs: w.durationMs,
      }))
      .filter((w) => w.text.length > 0);
    if (raw.length === 0) return [];
    const starts: number[] = [];
    for (const w of raw) starts.push(clamp(w.timeMs, startMs, endMs));
    for (let i = 1; i < starts.length; i++) {
      if (starts[i] < starts[i - 1]) starts[i] = starts[i - 1];
    }
    starts[0] = Math.max(startMs, Math.min(starts[0], endMs));
    return raw.map((w, i) => {
      const s = starts[i];
      let end: number;
      if (i + 1 < raw.length) {
        end = starts[i + 1];
        if (typeof w.durationMs === 'number' && w.durationMs > 0) {
          // YRC gives each word its own end; keep real pauses but never overlap the next word.
          end = Math.min(starts[i + 1], s + w.durationMs);
          end = Math.max(end, s);
        }
      } else if (typeof w.durationMs === 'number' && w.durationMs > 0) {
        end = Math.min(endMs, s + w.durationMs);
      } else {
        end = Math.min(endMs, s + estimateWordMs(estimateSyllables(w.text)));
      }
      return { text: w.text, startMs: s, endMs: Math.max(s, end) };
    });
  }

  const tokens = tokenizeWords(params.text);
  if (tokens.length === 0) return [];
  const n = tokens.length;
  const weights = tokens.map((t) => estimateWordMs(estimateSyllables(t)));
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;

  // Natural singing length: don't stretch across long instrumental gaps.
  const singing = Math.min(available, totalWeight);
  const minStep = available > 0 ? Math.min(40, Math.floor(available / n)) : 0;

  const starts: number[] = [];
  let cumulative = 0;
  let prevStart = startMs - minStep;
  for (let i = 0; i < n; i++) {
    let s = startMs + (cumulative / totalWeight) * singing;
    s = Math.max(s, prevStart + minStep);
    s = clamp(s, startMs, endMs);
    starts.push(s);
    prevStart = s;
    cumulative += weights[i];
  }
  starts[0] = startMs;
  const singEnd = Math.min(endMs, startMs + singing);
  return tokens.map((text, i) => ({
    text,
    startMs: starts[i],
    endMs: i + 1 < n ? starts[i + 1] : Math.max(starts[i], singEnd),
  }));
}
