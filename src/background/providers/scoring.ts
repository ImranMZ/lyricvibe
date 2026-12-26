import type { TrackInfo } from '../../core/lyrics/model';
import { parseLrc } from '../../core/lyrics/lrc';
import { isFakeLrc } from '../../core/lyrics/fakeLrc';
import { firstArtist, normalizeKey } from '../../core/track/normalize';

export interface ScoreCandidate {
  trackName?: string | null;
  artistName?: string | null;
  albumName?: string | null;
  duration?: number | null;
  instrumental?: boolean | null;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
  isFakeLRC?: boolean | null;
}

export const MATCH_THRESHOLD = 55;

function tokens(s: string): string[] {
  return normalizeKey(s).split(' ').filter(Boolean);
}

function tokenOverlap(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let common = 0;
  for (const t of setA) if (setB.has(t)) common++;
  return common / (setA.size + setB.size - common);
}

function titleScore(candidateTitle: string, trackTitle: string): number {
  const a = normalizeKey(candidateTitle);
  const b = normalizeKey(trackTitle);
  if (!a || !b) return 0;
  if (a === b) return 60;
  if (a.includes(b) || b.includes(a)) return 45;
  const ta = a.split(' ').filter((t) => t.length > 1);
  const tb = b.split(' ').filter((t) => t.length > 1);
  return Math.round(tokenOverlap(ta.length ? ta : tokens(candidateTitle), tb.length ? tb : tokens(trackTitle)) * 35);
}

function artistScore(candidateArtist: string, trackArtist: string): number {
  const a = normalizeKey(firstArtist(candidateArtist));
  const b = normalizeKey(firstArtist(trackArtist));
  if (!a || !b) return 0;
  if (a === b) return 30;
  if (a.includes(b) || b.includes(a)) return 20;
  return Math.round(tokenOverlap(tokens(candidateArtist), tokens(trackArtist)) * 15);
}

/** Deterministic candidate score (max ~110, pass threshold 55). */
export function scoreCandidate(c: ScoreCandidate, track: TrackInfo): number {
  let score = 0;
  score += titleScore(c.trackName ?? '', track.cleanTitle || track.title);
  score += artistScore(c.artistName ?? '', track.cleanArtist || track.artist);

  if (track.album && c.albumName) {
    const a = normalizeKey(c.albumName);
    const b = normalizeKey(track.album);
    if (a && b && (a === b || a.includes(b) || b.includes(a))) score += 5;
  }

  if (track.durationMs > 0 && typeof c.duration === 'number' && c.duration > 0) {
    const diffSec = Math.abs(c.duration * 1000 - track.durationMs) / 1000;
    if (diffSec <= 3) score += 10;
    else if (diffSec <= 10) score += 5;
    else score -= 12;
  }

  if (c.instrumental) score -= 40;
  if (c.isFakeLRC) score -= 40;
  if (c.syncedLyrics) {
    const parsed = parseLrc(c.syncedLyrics);
    if (parsed.synced && parsed.lines.length >= 4 && isFakeLrc(parsed)) score -= 40;
    else score += 5;
  }

  return score;
}

export function pickBestCandidate<T extends ScoreCandidate>(
  candidates: T[],
  track: TrackInfo,
  threshold: number = MATCH_THRESHOLD,
): { candidate: T; score: number } | null {
  let best: { candidate: T; score: number } | null = null;
  for (const c of candidates) {
    const score = scoreCandidate(c, track);
    if (!best || score > best.score) best = { candidate: c, score };
  }
  if (!best || best.score < threshold) return null;
  return best;
}
