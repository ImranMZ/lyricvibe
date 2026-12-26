import type { ApiErrorCode } from './providers/apiFetch';

/** Weighted failure contributions (NOT_FOUND / ABORTED never count against an API). */
export const FAILURE_WEIGHTS: Partial<Record<ApiErrorCode, number>> = {
  TIMEOUT: 0.5,
  NETWORK: 1,
  SERVER: 1.5,
  RATE_LIMITED: 2,
  UNAUTHORIZED: 1,
  ABORTED: 0,
  NOT_FOUND: 0,
};

export interface CircuitBreakerOptions {
  name?: string;
  threshold?: number;
  cooldownMs?: number;
  now?: () => number;
}

/**
 * Per-API circuit breaker. Replaces v1's global `lastErrorType`: health state is explicit and
 * scoped per provider, so a failure on one song can never poison the next request.
 */
export class CircuitBreaker {
  readonly name: string;
  private readonly threshold: number;
  private readonly cooldownMs: number;
  private readonly now: () => number;
  private score = 0;
  private degradedUntil = 0;

  constructor(opts: CircuitBreakerOptions = {}) {
    this.name = opts.name ?? 'api';
    this.threshold = opts.threshold ?? 5;
    this.cooldownMs = opts.cooldownMs ?? 30000;
    this.now = opts.now ?? (() => Date.now());
  }

  private refresh(): void {
    if (this.degradedUntil > 0 && this.now() >= this.degradedUntil) {
      this.degradedUntil = 0;
      this.score = 0;
    }
  }

  get degraded(): boolean {
    this.refresh();
    return this.degradedUntil > 0;
  }

  /** True when a request may be attempted against the API. */
  allow(): boolean {
    return !this.degraded;
  }

  recordFailure(code: ApiErrorCode): void {
    const w = FAILURE_WEIGHTS[code] ?? 0;
    if (w <= 0) return;
    this.refresh();
    this.score += w;
    if (this.score >= this.threshold) {
      this.degradedUntil = this.now() + this.cooldownMs;
    }
  }

  recordSuccess(): void {
    this.score = 0;
    this.degradedUntil = 0;
  }

  reset(): void {
    this.score = 0;
    this.degradedUntil = 0;
  }

  get failureScore(): number {
    this.refresh();
    return this.score;
  }
}
