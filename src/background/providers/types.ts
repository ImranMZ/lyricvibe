import type { ApiErrorCode, FetchLike } from './apiFetch';
import type { CircuitBreaker } from '../health';

export interface ProviderResult {
  provider: 'LRCLIB' | 'lyrics.ovh';
  rawSynced: string;
  rawPlain: string;
  trackName: string;
  artistName: string;
  albumName: string;
  matchScore: number;
}

export type ProviderOutcome =
  | { ok: true; result: ProviderResult }
  | { ok: false; kind: 'not-found' }
  | { ok: false; kind: 'api'; code: ApiErrorCode };

export interface ProviderContext {
  signal: AbortSignal;
  breaker?: CircuitBreaker;
  fetchImpl?: FetchLike;
}
