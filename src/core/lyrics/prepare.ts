import type { LayerSpec, LineRole, LyricLine, ParsedLrc, WordToken } from './model';
import { buildWordTimings } from './wordTiming';

export type LayoutCycles = Partial<Record<LineRole, string[]>>;

/** Deterministic default layout order per role (no hash randomness). */
export const DEFAULT_LAYOUTS: Record<LineRole, string[]> = {
  main: ['center', 'lower', 'center', 'upper-left', 'center', 'lower-right'],
  mixed: ['stack', 'corner', 'center', 'lower'],
  punch: ['center', 'lower', 'center', 'right'],
  tag: ['lower-right', 'upper-left', 'lower'],
};

export const TAG_OPENERS = /^(is|are|was|were|not|no|never|only|all)\b/i;
export const SETUP_OPENERS = /^(when|if|and|so|'?cause|but|now|then|i)\b/i;

export function layoutFor(cycles: LayoutCycles | undefined, role: LineRole, index: number): string {
  const custom = cycles?.[role];
  const list = custom && custom.length > 0 ? custom : DEFAULT_LAYOUTS[role];
  const i = ((index % list.length) + list.length) % list.length;
  return list[i];
}

export function classifyRole(text: string, wordCount: number, isRepeated: boolean): LineRole {
  const lower = text.trim().toLowerCase();
  if (wordCount <= 5 && TAG_OPENERS.test(lower)) return 'tag';
  if (isRepeated || wordCount <= 3 || text.length <= 14) return 'punch';
  if (/[!]$/.test(text.trim()) && wordCount <= 7) return 'punch';
  if (wordCount >= 8 || /[,;:?]/.test(text) || (wordCount >= 5 && SETUP_OPENERS.test(lower))) {
    return 'mixed';
  }
  return 'main';
}

/** Split a line into visual layers, preserving word indices so timings stay attached. */
export function composeLayers(words: WordToken[], role: LineRole): LayerSpec[] {
  const n = words.length;
  if (n === 0) return [];
  if (role === 'tag') return [{ kind: 'tag', wordStart: 0, wordEnd: n }];
  if (role === 'mixed' && n >= 4) {
    let split = Math.min(n - 1, Math.max(1, Math.ceil(n * 0.4)));
    for (let i = 1; i < n - 1 && i <= Math.ceil(n * 0.7); i++) {
      if (/[,;:]$/.test(words[i - 1].text)) {
        split = i;
        break;
      }
    }
    return [
      { kind: 'support', wordStart: 0, wordEnd: split },
      { kind: 'main', wordStart: split, wordEnd: n },
    ];
  }
  return [{ kind: 'main', wordStart: 0, wordEnd: n }];
}

/** How long a synced line lingers after its final word finishes singing (unless the next line starts sooner). */
export const CLEAR_TAIL_MS = 500;

function clearAtFor(startMs: number, endMs: number, words: WordToken[]): number {
  if (words.length === 0) return endMs;
  const lastEnd = words[words.length - 1].endMs;
  const candidate = Math.max(startMs + 400, lastEnd + CLEAR_TAIL_MS);
  return Math.min(endMs, candidate);
}

export interface PrepareOptions {
  layoutCycles?: LayoutCycles;
  durationMs?: number;
}

/**
 * Turn a parsed LRC document into renderable lines with word timings, roles, layers, layout hints,
 * end times and clear times. Pure and deterministic.
 */
export function prepareLyrics(parsed: ParsedLrc, opts: PrepareOptions = {}): LyricLine[] {
  const durationMs = opts.durationMs && opts.durationMs > 0 ? opts.durationMs : 0;
  const out: LyricLine[] = [];

  if (parsed.synced && parsed.lines.length > 0) {
    const src = parsed.lines;
    for (let i = 0; i < src.length; i++) {
      const cur = src[i];
      const next = src[i + 1];
      const startMs = cur.startMs;
      let endMs: number;
      if (next) endMs = next.startMs;
      else if (durationMs > startMs) endMs = Math.max(startMs + 1500, durationMs);
      else endMs = startMs + 4500;
      if (endMs <= startMs) endMs = startMs + 500;

      const words = buildWordTimings({ text: cur.text, startMs, endMs, explicit: cur.words });
      const text = cur.text;
      const isRepeated = i > 0 && src[i - 1].text.trim().toLowerCase() === text.trim().toLowerCase();
      const role = classifyRole(text, words.length, isRepeated);
      out.push({
        index: i,
        startMs,
        endMs,
        clearAtMs: clearAtFor(startMs, endMs, words),
        text,
        words,
        hasExplicitWordTiming: !!cur.words && cur.words.length > 0,
        role,
        layoutHint: layoutFor(opts.layoutCycles, role, i),
        layers: composeLayers(words, role),
        source: cur.words && cur.words.length > 0 ? 'enhanced' : 'line',
      });
    }
    return out;
  }

  // Plain text: spread lines evenly across the known duration (or 3 s per line).
  const plainLines = parsed.lines.filter((l) => l.text.trim().length > 0);
  if (plainLines.length === 0) return [];
  const total = durationMs > 0 ? durationMs : plainLines.length * 3000;
  const slot = total / plainLines.length;
  for (let i = 0; i < plainLines.length; i++) {
    const text = plainLines[i].text;
    const startMs = Math.round(i * slot);
    const endMs = Math.round((i + 1) * slot);
    const words = buildWordTimings({ text, startMs, endMs });
    const isRepeated = i > 0 && plainLines[i - 1].text.trim().toLowerCase() === text.trim().toLowerCase();
    const role = classifyRole(text, words.length, isRepeated);
    out.push({
      index: i,
      startMs,
      endMs,
      clearAtMs: endMs,
      text,
      words,
      hasExplicitWordTiming: false,
      role,
      layoutHint: layoutFor(opts.layoutCycles, role, i),
      layers: composeLayers(words, role),
      source: 'plain',
    });
  }
  return out;
}
