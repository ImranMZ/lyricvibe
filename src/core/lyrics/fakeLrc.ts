import type { ParsedLrc } from './model';

/**
 * Heuristic detection of "fake" synced LRC (plain text sprinkled with uniformly spaced timestamps).
 * Real lyrics have irregular gaps; synthetic timing has near-zero gap variance or a perfectly uniform
 * progression starting at 0.
 */
export function isFakeLrc(parsed: Pick<ParsedLrc, 'synced' | 'lines'> | { startMs: number }[]): boolean {
  const lines = Array.isArray(parsed) ? parsed : parsed.synced ? parsed.lines : [];
  if (lines.length < 6) return false;
  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const g = lines[i].startMs - lines[i - 1].startMs;
    if (g <= 0) return false;
    gaps.push(g);
  }
  const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  if (mean <= 0) return false;
  const variance = gaps.reduce((a, g) => a + (g - mean) ** 2, 0) / gaps.length;
  const cv = Math.sqrt(variance) / mean;
  if (cv < 0.08) return true;
  // Starts at 0 and every gap identical within 20 ms.
  if (lines[0].startMs === 0 && gaps.every((g) => Math.abs(g - gaps[0]) <= 20)) return true;
  return false;
}
