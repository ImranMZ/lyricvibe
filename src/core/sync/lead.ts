/**
 * Effective lyric clock offset: the global default offset (Settings → Sync) plus the per-track
 * user offset. Positive values shift lyrics later (they appear when the track clock passes the
 * timestamp + offset); negative values bring lyrics earlier.
 *
 * v2 no longer applies a hidden negative "pacing lead": lines activate exactly at their timestamp
 * (plus these offsets). Any timing drift is corrected in the clock layer (slew/snap).
 */
export function effectiveOffsetMs(defaultOffsetMs: number, userOffsetMs: number): number {
  const base = Number.isFinite(defaultOffsetMs) ? defaultOffsetMs : 0;
  const user = Number.isFinite(userOffsetMs) ? userOffsetMs : 0;
  return base + user;
}
