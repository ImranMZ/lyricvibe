import type { ParsedLrc, ParsedLrcLine, RawWord } from './model';

const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/g;
const TIMESTAMP_RE = /^(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?$/;
const WORD_TAG_RE = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
const LATIN_OR_DIGIT = /[A-Za-z0-9\u00C0-\u024F]/;

export function cleanLyricText(text: string): string {
  return text.normalize('NFC').replace(ZERO_WIDTH, '').replace(/\s+/g, ' ').trim();
}

/** Convert `mm`, `ss`, optional fractional digits into milliseconds. */
export function timestampToMs(min: string, sec: string, frac?: string): number {
  const m = parseInt(min, 10);
  const s = parseInt(sec, 10);
  let ms = 0;
  if (frac) {
    if (frac.length === 1) ms = parseInt(frac, 10) * 100;
    else if (frac.length === 2) ms = parseInt(frac, 10) * 10;
    else ms = parseInt(frac.slice(0, 3), 10);
  }
  return m * 60000 + s * 1000 + ms;
}

function parseTimestamp(content: string): number | null {
  const m = TIMESTAMP_RE.exec(content.trim());
  if (!m) return null;
  return timestampToMs(m[1], m[2], m[3]);
}

/**
 * Join word tokens into readable text. Spaces are inserted between Latin/digit tokens (and between a
 * Latin token and a neighbouring punctuation token), but never between CJK tokens.
 */
export function joinWordTexts(tokens: string[]): string {
  let out = '';
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!tok) continue;
    if (out.length > 0) {
      const prevLast = out.slice(-1);
      // Insert a space only when at least one side is Latin/digit; CJK stays unspaced and
      // punctuation tokens stay attached to the previous word.
      const nextIsPunct = !LATIN_OR_DIGIT.test(tok.charAt(0));
      if (!nextIsPunct && (LATIN_OR_DIGIT.test(prevLast) || LATIN_OR_DIGIT.test(tok.charAt(0)))) out += ' ';
    }
    out += tok;
  }
  return cleanLyricText(out);
}

function parseWordTags(content: string, lineTimeMs: number, offsetMs: number): RawWord[] | undefined {
  WORD_TAG_RE.lastIndex = 0;
  const matches = Array.from(content.matchAll(WORD_TAG_RE));
  if (matches.length === 0) return undefined;
  const shift = (t: number) => Math.max(0, t - offsetMs);
  const words: RawWord[] = [];
  const firstIdx = matches[0].index ?? 0;
  const pre = cleanLyricText(content.slice(0, firstIdx));
  if (pre) words.push({ text: pre, timeMs: shift(lineTimeMs) });
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const startIdx = (m.index ?? 0) + m[0].length;
    const endIdx = i + 1 < matches.length ? (matches[i + 1].index ?? content.length) : content.length;
    const text = cleanLyricText(content.slice(startIdx, endIdx));
    if (!text) continue;
    const t = shift(timestampToMs(m[1], m[2], m[3]));
    words.push({ text, timeMs: t });
  }
  return words.length > 0 ? words : undefined;
}

/**
 * Parse LRC (standard and enhanced word-level).
 *
 * `[offset:±ms]` follows the common convention: a positive offset makes lyrics appear earlier
 * (timestamps are reduced by the offset).
 */
export function parseLrc(raw: string): ParsedLrc {
  const normalized = (raw ?? '').replace(/\r\n?/g, '\n');
  const srcLines = normalized.split('\n');
  let offsetMs = 0;
  const collected: ParsedLrcLine[] = [];
  let hasWordTiming = false;

  for (const src of srcLines) {
    const line = src.replace(ZERO_WIDTH, '');
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (/^\[offset:\s*[+-]?\d+\s*\]$/i.test(trimmed)) {
      offsetMs = parseInt(trimmed.replace(/^\[offset:\s*/i, ''), 10) || 0;
      continue;
    }

    // Leading bracket tags.
    const tags: string[] = [];
    let rest = trimmed;
    let match: RegExpExecArray | null;
    const tagRe = /^\[([^\]]*)\]/;
    while ((match = tagRe.exec(rest))) {
      tags.push(match[1]);
      rest = rest.slice(match[0].length).trimStart();
    }

    const times: number[] = [];
    for (const tag of tags) {
      const t = parseTimestamp(tag);
      if (t !== null) times.push(t);
    }
    if (times.length === 0) {
      // Metadata tag or untimed lyric line in a synced file: handled by plain-mode fallback below.
      continue;
    }

    const content = rest.trim();
    const rawWords = content.includes('<') ? parseWordTags(content, times[0], offsetMs) : undefined;
    const text = rawWords ? joinWordTexts(rawWords.map((w) => w.text)) : cleanLyricText(content);
    if (!text) continue;

    for (const t of times) {
      const startMs = Math.max(0, t - offsetMs);
      let words: RawWord[] | undefined;
      if (rawWords) {
        const delta = startMs - Math.max(0, times[0] - offsetMs);
        words = rawWords.map((w) => ({ text: w.text, timeMs: Math.max(0, w.timeMs + delta) }));
        hasWordTiming = true;
      }
      collected.push({ startMs, text, words });
    }
  }

  if (collected.length > 0) {
    collected.sort((a, b) => a.startMs - b.startMs);
    // Drop duplicate timestamps (keep the first, stable order).
    const seen = new Set<number>();
    const deduped: ParsedLrcLine[] = [];
    for (const l of collected) {
      if (seen.has(l.startMs)) continue;
      seen.add(l.startMs);
      deduped.push(l);
    }
    return { synced: true, offsetMs, hasWordTiming, lines: deduped };
  }

  // Plain text fallback (no timestamps anywhere).
  const plain: ParsedLrcLine[] = [];
  for (const src of srcLines) {
    const t = cleanLyricText(src);
    if (!t) continue;
    if (/^\[(ar|ti|al|by|length|offset|re|ve|tool|id):/i.test(t)) continue;
    plain.push({ startMs: 0, text: t });
  }
  return { synced: false, offsetMs, hasWordTiming: false, lines: plain };
}

/** True when a parsed document contains real timed lines. */
export function hasTimedLines(parsed: ParsedLrc): boolean {
  return parsed.synced && parsed.lines.length > 0;
}
