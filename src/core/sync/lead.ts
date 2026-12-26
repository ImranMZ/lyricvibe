import type { LyricLine } from '../lyrics/model';

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Deterministic pacing lead (negative = lyrics appear slightly before their timestamp) derived from
 * the median line gap, average word density and an optional theme motion bias.
 *
 * This replaces v1's runtime "auto-calibration", which compared the rendered lyric clock against
 * the very timestamp that triggered rendering (self-referential, ~0 by construction) and then
 * drifted offsets due to a sign error. Any real drift is corrected in the clock layer (slew/snap).
 */
export function computeLeadMs(lines: LyricLine[], themeBiasMs = 0): number {
  if (lines.length < 2) return clamp(-80 + themeBiasMs, -400, 100);
  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const g = lines[i].startMs - lines[i - 1].startMs;
    if (g > 0) gaps.push(g);
  }
  if (gaps.length === 0) return clamp(-80 + themeBiasMs, -400, 100);
  gaps.sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)];
  const gapLead = -clamp(Math.round(median * 0.1), 40, 180);
  const totalWords = lines.reduce((sum, l) => sum + Math.max(1, l.words.length), 0);
  const avgWords = totalWords / lines.length;
  const densityLead = -clamp(Math.round(avgWords * 6), 0, 60);
  return clamp(gapLead + densityLead + themeBiasMs, -400, 100);
}

export function effectiveOffsetMs(leadMs: number, userOffsetMs: number): number {
  return leadMs + userOffsetMs;
}
