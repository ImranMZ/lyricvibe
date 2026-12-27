import type { ParsedLrc, ParsedLrcLine, RawWord } from './model';

const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/g;
const TIMESTAMP_RE = /^(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?$/;
const WORD_TAG_RE = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
const CJK_EDGE = /[\u1100-\u11FF\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;
const WORD_START = /^[\p{L}\p{N}]/u;
/** NetEase YRC line header: `[lineStartMs,lineDurationMs]` followed by `(startMs,durationMs,flag)text`. */
const YRC_HEADER_RE = /^\[(\d+),(\d+)\]\s*(.*)$/;
const YRC_WORD_RE = /\((\d+),(\d+),-?\d+\)/g;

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
 * Join word tokens into readable text. A space is inserted before any token starting with a
 * letter/digit unless both edge characters are CJK (CJK stays unspaced). Punctuation-starting
 * tokens attach to the previous word. This keeps Latin, Arabic/Urdu, Cyrillic, etc. readable.
 */
export function joinWordTexts(tokens: string[]): string {
  let out = '';
  for (const tok of tokens) {
    if (!tok) continue;
    if (out.length > 0) {
      const prevLast = out.slice(-1);
      const nextFirst = tok.charAt(0);
      const cjkPair = CJK_EDGE.test(prevLast) && CJK_EDGE.test(nextFirst);
      if (WORD_START.test(tok) && !cjkPair) out += ' ';
    }
    out += tok;
  }
  return cleanLyricText(out);
}

/** Parse a NetEase YRC word-timed line body into raw words (absolute ms timestamps). */
function parseYrcWords(content: string, offsetMs: number, lineStartMs: number): RawWord[] | undefined {
  YRC_WORD_RE.lastIndex = 0;
  const matches = Array.from(content.matchAll(YRC_WORD_RE));
  if (matches.length === 0) return undefined;
  const shift = (t: number) => Math.max(0, t - offsetMs);
  const words: RawWord[] = [];
  const pre = cleanLyricText(content.slice(0, matches[0].index ?? 0));
  if (pre) words.push({ text: pre, timeMs: shift(lineStartMs) });
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const startIdx = (m.index ?? 0) + m[0].length;
    const endIdx = i + 1 < matches.length ? (matches[i + 1].index ?? content.length) : content.length;
    const text = cleanLyricText(content.slice(startIdx, endIdx));
    if (!text) continue;
    const dur = parseInt(m[2], 10);
    const word: RawWord = { text, timeMs: shift(parseInt(m[1], 10)) };
    if (Number.isFinite(dur) && dur > 0) word.durationMs = dur;
    words.push(word);
  }
  return words.length > 0 ? words : undefined;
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

    // NetEase YRC word-timed line: `[startMs,durationMs](wStart,wDur,flag)word ...`.
    const yrcMatch = YRC_HEADER_RE.exec(trimmed);
    if (yrcMatch) {
      const lineStartMs = parseInt(yrcMatch[1], 10);
      const body = yrcMatch[3].trim();
      const startMs = Math.max(0, lineStartMs - offsetMs);
      const yrcWords = body ? parseYrcWords(body, offsetMs, lineStartMs) : undefined;
      if (yrcWords) {
        const text = joinWordTexts(yrcWords.map((w) => w.text));
        if (text) {
          collected.push({ startMs, text, words: yrcWords });
          hasWordTiming = true;
        }
      } else if (body) {
        const text = cleanLyricText(body);
        if (text) collected.push({ startMs, text });
      }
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
        words = rawWords.map((w) => ({
          ...w,
          timeMs: Math.max(0, w.timeMs + delta),
        }));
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
