import { describe, expect, it } from 'vitest';
import { CircuitBreaker, FAILURE_WEIGHTS } from '../../src/background/health';

describe('CircuitBreaker', () => {
  it('starts healthy and allows requests', () => {
    const b = new CircuitBreaker();
    expect(b.name).toBe('api');
    expect(b.degraded).toBe(false);
    expect(b.allow()).toBe(true);
    expect(b.failureScore).toBe(0);
  });

  it('ignores NOT_FOUND and ABORTED failures', () => {
    const b = new CircuitBreaker({ threshold: 1 });
    b.recordFailure('NOT_FOUND');
    b.recordFailure('ABORTED');
    expect(b.failureScore).toBe(0);
    expect(b.degraded).toBe(false);
    expect(FAILURE_WEIGHTS.NOT_FOUND).toBe(0);
    expect(FAILURE_WEIGHTS.ABORTED).toBe(0);
  });

  it('accumulates weighted failures and degrades at the threshold', () => {
    const b = new CircuitBreaker({ threshold: 5 });
    b.recordFailure('RATE_LIMITED'); // 2
    b.recordFailure('SERVER'); // 1.5
    expect(b.failureScore).toBe(3.5);
    expect(b.degraded).toBe(false);
    b.recordFailure('SERVER'); // 5.0
    expect(b.degraded).toBe(true);
    expect(b.allow()).toBe(false);
  });

  it('recovers automatically after the cooldown', () => {
    let t = 1000;
    const b = new CircuitBreaker({ threshold: 3, cooldownMs: 30_000, now: () => t });
    b.recordFailure('NETWORK');
    b.recordFailure('RATE_LIMITED'); // degraded until 31_000
    expect(b.degraded).toBe(true);
    t = 30_999;
    expect(b.degraded).toBe(true);
    expect(b.allow()).toBe(false);
    t = 31_000;
    expect(b.degraded).toBe(false);
    expect(b.allow()).toBe(true);
    expect(b.failureScore).toBe(0);
  });

  it('recordSuccess resets score and degradation', () => {
    const b = new CircuitBreaker({ threshold: 2 });
    b.recordFailure('RATE_LIMITED');
    expect(b.degraded).toBe(true);
    b.recordSuccess();
    expect(b.degraded).toBe(false);
    expect(b.failureScore).toBe(0);
  });

  it('reset clears state', () => {
    const b = new CircuitBreaker({ threshold: 1 });
    b.recordFailure('SERVER');
    expect(b.degraded).toBe(true);
    b.reset();
    expect(b.degraded).toBe(false);
    expect(b.failureScore).toBe(0);
  });

  it('keeps breakers scoped independently', () => {
    const a = new CircuitBreaker({ name: 'a', threshold: 1 });
    const c = new CircuitBreaker({ name: 'c', threshold: 1 });
    a.recordFailure('SERVER');
    expect(a.degraded).toBe(true);
    expect(c.degraded).toBe(false);
    expect(c.name).toBe('c');
  });
});
