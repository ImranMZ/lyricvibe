import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  classifyHttpStatus,
  clearInflight,
  fetchJson,
  type FetchLike,
} from '../../src/background/providers/apiFetch';

function response(data: unknown, status = 200): Awaited<ReturnType<FetchLike>> {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  };
}

beforeEach(() => {
  clearInflight();
});

afterEach(() => {
  clearInflight();
  vi.useRealTimers();
});

describe('classifyHttpStatus', () => {
  it('maps client and server statuses to API error codes', () => {
    expect(classifyHttpStatus(400)).toBe('NOT_FOUND');
    expect(classifyHttpStatus(404)).toBe('NOT_FOUND');
    expect(classifyHttpStatus(401)).toBe('UNAUTHORIZED');
    expect(classifyHttpStatus(403)).toBe('UNAUTHORIZED');
    expect(classifyHttpStatus(429)).toBe('RATE_LIMITED');
    expect(classifyHttpStatus(408)).toBe('TIMEOUT');
    expect(classifyHttpStatus(504)).toBe('TIMEOUT');
    expect(classifyHttpStatus(500)).toBe('SERVER');
    expect(classifyHttpStatus(502)).toBe('SERVER');
    expect(classifyHttpStatus(503)).toBe('SERVER');
    expect(classifyHttpStatus(418)).toBe('NETWORK');
    expect(classifyHttpStatus(302)).toBe('NETWORK');
  });
});

describe('fetchJson', () => {
  it('returns parsed JSON and sends the JSON accept header', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () => response({ hello: 'world' }));
    const res = await fetchJson<{ hello: string }>('https://api.test/a', { fetchImpl, timeoutMs: 1000 });
    expect(res).toEqual({ ok: true, data: { hello: 'world' } });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.test/a');
    expect(init?.headers).toEqual({ Accept: 'application/json' });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('maps non-OK HTTP statuses and keeps the status code', async () => {
    for (const [status, error] of [
      [400, 'NOT_FOUND'],
      [404, 'NOT_FOUND'],
      [401, 'UNAUTHORIZED'],
      [403, 'UNAUTHORIZED'],
      [429, 'RATE_LIMITED'],
      [408, 'TIMEOUT'],
      [504, 'TIMEOUT'],
      [500, 'SERVER'],
      [503, 'SERVER'],
      [418, 'NETWORK'],
    ] as const) {
      clearInflight();
      const fetchImpl: FetchLike = async () => response({}, status);
      expect(await fetchJson('https://api.test/status', { fetchImpl, timeoutMs: 1000 })).toEqual({
        ok: false,
        error,
        status,
      });
    }
  });

  it('classifies a timeout as TIMEOUT and aborts the underlying request', async () => {
    let abortedSignal: AbortSignal | undefined;
    const fetchImpl: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        abortedSignal = init?.signal;
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    const res = await fetchJson('https://api.test/slow', { fetchImpl, timeoutMs: 10 });
    expect(res).toEqual({ ok: false, error: 'TIMEOUT' });
    expect(abortedSignal?.aborted).toBe(true);
  });

  it('classifies network failures and JSON parse errors as NETWORK', async () => {
    const rejecting: FetchLike = async () => {
      throw new Error('offline');
    };
    expect(await fetchJson('https://api.test/offline', { fetchImpl: rejecting, timeoutMs: 1000 })).toEqual({
      ok: false,
      error: 'NETWORK',
    });

    const badJson: FetchLike = async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('bad json');
      },
    });
    expect(await fetchJson('https://api.test/bad-json', { fetchImpl: badJson, timeoutMs: 1000 })).toEqual({
      ok: false,
      error: 'NETWORK',
    });
  });

  it('maps an AbortError that is not a timeout to ABORTED', async () => {
    const fetchImpl: FetchLike = async () => {
      const err = new Error('aborted externally');
      err.name = 'AbortError';
      throw err;
    };
    expect(await fetchJson('https://api.test/aborted', { fetchImpl, timeoutMs: 1000 })).toEqual({
      ok: false,
      error: 'ABORTED',
    });
  });

  it('treats non-AbortError values and missing fetch implementations as NETWORK', async () => {
    const throwingNull: FetchLike = async () => {
      throw null;
    };
    expect(await fetchJson('https://api.test/null-error', { fetchImpl: throwingNull, timeoutMs: 1000 })).toEqual({
      ok: false,
      error: 'NETWORK',
    });
  });

  it('dedupes concurrent requests for the exact same URL', async () => {
    let resolveFetch: ((value: Awaited<ReturnType<FetchLike>>) => void) | null = null;
    const fetchImpl = vi.fn<FetchLike>(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const secondImpl = vi.fn<FetchLike>(async () => response({ other: true }));

    const p1 = fetchJson<{ n: number }>('https://api.test/dedupe', { fetchImpl, timeoutMs: 1000 });
    const p2 = fetchJson<{ n: number }>('https://api.test/dedupe', {
      fetchImpl: secondImpl,
      timeoutMs: 5000,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(secondImpl).not.toHaveBeenCalled();

    resolveFetch!(response({ n: 7 }));
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual({ ok: true, data: { n: 7 } });
    expect(r2).toEqual({ ok: true, data: { n: 7 } });
    expect(secondImpl).not.toHaveBeenCalled();
  });

  it('does not dedupe different URLs and forgets completed in-flight requests', async () => {
    const fetchImpl = vi.fn<FetchLike>(async (url) => response({ url }));
    const a = await fetchJson<{ url: string }>('https://api.test/one', { fetchImpl, timeoutMs: 1000 });
    const b = await fetchJson<{ url: string }>('https://api.test/two', { fetchImpl, timeoutMs: 1000 });
    const aAgain = await fetchJson<{ url: string }>('https://api.test/one', { fetchImpl, timeoutMs: 1000 });
    expect(a).toEqual({ ok: true, data: { url: 'https://api.test/one' } });
    expect(b).toEqual({ ok: true, data: { url: 'https://api.test/two' } });
    expect(aAgain).toEqual(a);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('returns ABORTED immediately for a pre-aborted caller signal', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () => response({ n: 1 }));
    const ac = new AbortController();
    ac.abort();
    const res = await fetchJson('https://api.test/pre-aborted', {
      fetchImpl,
      timeoutMs: 1000,
      signal: ac.signal,
    });
    expect(res).toEqual({ ok: false, error: 'ABORTED' });
  });

  it('aborts only the caller that requested it while a shared caller still resolves', async () => {
    let resolveFetch: ((value: Awaited<ReturnType<FetchLike>>) => void) | null = null;
    const fetchImpl = vi.fn<FetchLike>(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const ac = new AbortController();
    const abortedCaller = fetchJson<{ ok: boolean }>('https://api.test/shared', {
      fetchImpl,
      timeoutMs: 1000,
      signal: ac.signal,
    });
    const sharedCaller = fetchJson<{ ok: boolean }>('https://api.test/shared', {
      fetchImpl,
      timeoutMs: 1000,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    ac.abort();
    expect(await abortedCaller).toEqual({ ok: false, error: 'ABORTED' });

    resolveFetch!(response({ ok: true }));
    expect(await sharedCaller).toEqual({ ok: true, data: { ok: true } });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('resolves the shared caller as NETWORK if the underlying deduped request rejects', async () => {
    let rejectFetch: ((reason: unknown) => void) | null = null;
    const fetchImpl: FetchLike = () =>
      new Promise((_resolve, reject) => {
        rejectFetch = reject;
      });
    const caller = fetchJson('https://api.test/reject', { fetchImpl, timeoutMs: 1000 });
    rejectFetch!(new Error('socket hang up'));
    expect(await caller).toEqual({ ok: false, error: 'NETWORK' });
  });

  it('clears the in-flight map between tests via clearInflight', async () => {
    let resolveFetch: ((value: Awaited<ReturnType<FetchLike>>) => void) | null = null;
    const first: FetchLike = () =>
      new Promise((resolve) => {
        resolveFetch = resolve;
      });
    const p = fetchJson('https://api.test/leak', { fetchImpl: first, timeoutMs: 1000 });
    clearInflight();
    const second = vi.fn<FetchLike>(async () => response({ fresh: true }));
    const res = await fetchJson<{ fresh: boolean }>('https://api.test/leak', {
      fetchImpl: second,
      timeoutMs: 1000,
    });
    expect(res).toEqual({ ok: true, data: { fresh: true } });
    resolveFetch!(response({ fresh: false }));
    await p;
  });
});
