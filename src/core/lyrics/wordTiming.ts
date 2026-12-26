import type { RawWord, WordToken } from './model';
import { cleanLyricText } from './lrc';

const CJK_RE = /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/;
const WORD_LIKE_RE = /[\p{L}\p{N}]/u;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Rough syllable estimate: CJK chars count 1 each, Latin counts vowel groups. */
export function estimateSyllables(raw: string): number {
  const word = raw.replace(/[^\p{L}\p{N}']/gu, '').toLowerCase();
  if (!word) return 0;
  let cjk = 0;
  let latin = '';
  for (const ch of word) {
    if (CJK_RE.test(ch)) cjk++;
    else latin += ch;
  }
  let syllables = cjk;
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
 * - Otherwise word timings are distributed across the line weighted by syllables, punctuation and
 *   word length, over `min(available, clamp(duration * 0.9, 500, 6000))`.
 */
export function buildWordTimings(params: WordTimingParams): WordToken[] {
  const startMs = Math.max(0, params.startMs);
  const endMs = Math.max(startMs, params.endMs);
  const available = endMs - startMs;

  if (params.explicit && params.explicit.length > 0) {
    const words = params.explicit.map((w) => cleanLyricText(w.text)).filter(Boolean);
    if (words.length === 0) return [];
    const starts: number[] = [];
    params.explicit.forEach((w) => {
      const text = cleanLyricText(w.text);
      if (!text) return;
      starts.push(clamp(w.timeMs, startMs, endMs));
    });
    for (let i = 1; i < starts.length; i++) {
      if (starts[i] < starts[i - 1]) starts[i] = starts[i - 1];
    }
    starts[0] = Math.max(startMs, Math.min(starts[0], endMs));
    return words.map((text, i) => ({
      text,
      startMs: starts[i],
      endMs: i + 1 < words.length ? starts[i + 1] : endMs,
    }));
  }

  const tokens = tokenizeWords(params.text);
  if (tokens.length === 0) return [];
  const n = tokens.length;
  const weights = tokens.map((t) => {
    let w = 1 + estimateSyllables(t);
    if (/[,;:.!?]$/.test(t)) w += 0.6;
    if (CJK_RE.test(t)) w += 0.3 * Array.from(t).filter((c) => CJK_RE.test(c)).length;
    else if (t.replace(/[^\p{L}\p{N}]/gu, '').length > 7) w += 0.5;
    return w;
  });
  // Give the last word a hold share so the line settles before it clears.
  weights[n - 1] += 0.8;

  let singing = available;
  if (available > 0) {
    const target = clamp(available * 0.9, 500, 6000);
    singing = Math.min(available, target);
  }
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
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
  return tokens.map((text, i) => ({
    text,
    startMs: starts[i],
    endMs: i + 1 < n ? starts[i + 1] : endMs,
  }));
}
