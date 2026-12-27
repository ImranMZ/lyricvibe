import type { LyricLine } from '../lyrics/model';

export type WordState = 'upcoming' | 'active' | 'done';

export interface SyncSnapshot {
  trackTimeMs: number;
  lyricTimeMs: number;
  /** Index of the last line whose start time has passed (-1 before the first line). */
  lineIndex: number;
  /** True while the current line has not reached its clear time. */
  lineVisible: boolean;
  lineProgress: number;
  wordIndex: number;
  wordStates: WordState[];
  /** Progress (0..1) through the active word; 0 when no word is active or the snapshot is empty. */
  wordProgress: number;
  wipeProgress: number;
  durationMs: number;
  playing: boolean;
  positionMs: number;
}

export interface SnapshotOptions {
  offsetMs: number;
  durationMs?: number;
  playing?: boolean;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function activeWordProgress(
  lyricTimeMs: number,
  wordIndex: number,
  states: WordState[],
  words: LyricLine['words'],
): number {
  if (wordIndex < 0 || wordIndex >= words.length || states[wordIndex] !== 'active') return 0;
  const w = words[wordIndex];
  const span = w.endMs - w.startMs;
  if (span <= 0) return 1;
  return clamp((lyricTimeMs - w.startMs) / span, 0, 1);
}

/** Binary search: index of the last line with startMs <= time, or -1. */
export function findLineIndex(lines: LyricLine[], timeMs: number): number {
  if (lines.length === 0) return -1;
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].startMs <= timeMs) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

export function buildSnapshot(lines: LyricLine[], trackTimeMs: number, opts: SnapshotOptions): SyncSnapshot {
  const offset = opts.offsetMs ?? 0;
  const lyricTimeMs = trackTimeMs - offset;
  const lineIndex = findLineIndex(lines, lyricTimeMs);
  const line = lineIndex >= 0 ? lines[lineIndex] : null;

  if (!line) {
    return {
      trackTimeMs,
      lyricTimeMs,
      lineIndex: -1,
      lineVisible: false,
      lineProgress: 0,
      wordIndex: -1,
      wordStates: [],
      wordProgress: 0,
      wipeProgress: 0,
      durationMs: opts.durationMs ?? 0,
      playing: opts.playing ?? false,
      positionMs: trackTimeMs,
    };
  }

  const lineVisible = lyricTimeMs < line.clearAtMs;
  const states: WordState[] = [];
  let wordIndex = -1;
  for (let i = 0; i < line.words.length; i++) {
    const w = line.words[i];
    if (lyricTimeMs >= w.endMs) {
      states.push('done');
      wordIndex = i;
    } else if (lyricTimeMs >= w.startMs) {
      states.push('active');
      wordIndex = i;
    } else {
      states.push('upcoming');
    }
  }

  let wipe = 0;
  if (line.words.length > 0) {
    if (lyricTimeMs >= line.clearAtMs) wipe = 1;
    else if (wordIndex >= 0) {
      const w = line.words[wordIndex];
      const frac = w.endMs > w.startMs ? clamp((lyricTimeMs - w.startMs) / (w.endMs - w.startMs), 0, 1) : 1;
      wipe = (wordIndex + frac) / line.words.length;
    }
    if (lyricTimeMs >= line.endMs) wipe = 1;
  }

  const span = Math.max(1, line.endMs - line.startMs);
  return {
    trackTimeMs,
    lyricTimeMs,
    lineIndex,
    lineVisible,
    lineProgress: clamp((lyricTimeMs - line.startMs) / span, 0, 1),
    wordIndex,
    wordStates: states,
    wordProgress: activeWordProgress(lyricTimeMs, wordIndex, states, line.words),
    wipeProgress: clamp(wipe, 0, 1),
    durationMs: opts.durationMs ?? 0,
    playing: opts.playing ?? false,
    positionMs: trackTimeMs,
  };
}
