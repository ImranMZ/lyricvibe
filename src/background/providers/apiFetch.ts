export type ApiErrorCode =
  | 'TIMEOUT'
  | 'NETWORK'
  | 'RATE_LIMITED'
  | 'SERVER'
  | 'UNAUTHORIZED'
  | 'NOT_FOUND'
  | 'ABORTED';

export type FetchResult<T> = { ok: true; data: T } | { ok: false; error: ApiErrorCode; status?: number };

export type FetchLike = (
  input: string,
  init?: { signal?: AbortSignal; headers?: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface FetchOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
}

export function classifyHttpStatus(status: number): ApiErrorCode {
  if (status === 404 || status === 400) return 'NOT_FOUND';
  if (status === 401 || status === 403) return 'UNAUTHORIZED';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 408 || status === 504) return 'TIMEOUT';
  if (status >= 500) return 'SERVER';
  return 'NETWORK';
}

const inflight = new Map<string, Promise<FetchResult<never>>>();

/** Test helper: forget in-flight requests. */
export function clearInflight(): void {
  inflight.clear();
}

async function rawFetch<T>(url: string, timeoutMs: number, fetchImpl?: FetchLike): Promise<FetchResult<T>> {
  const impl: FetchLike | undefined = fetchImpl ?? (globalThis.fetch as unknown as FetchLike | undefined);
  if (typeof impl !== 'function') return { ok: false, error: 'NETWORK' };
  const ac = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ac.abort();
  }, timeoutMs);
  try {
    const res = await impl(url, { signal: ac.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) return { ok: false, error: classifyHttpStatus(res.status), status: res.status };
    const data = (await res.json()) as T;
    return { ok: true, data };
  } catch (err) {
    if (timedOut) return { ok: false, error: 'TIMEOUT' };
    const name = (err as { name?: string } | null)?.name;
    if (name === 'AbortError') return { ok: false, error: 'ABORTED' };
    return { ok: false, error: 'NETWORK' };
  } finally {
    clearTimeout(timer);
  }
}

function raceAbort<T>(p: Promise<FetchResult<T>>, signal?: AbortSignal): Promise<FetchResult<T>> {
  if (!signal) return p;
  if (signal.aborted) return Promise.resolve({ ok: false, error: 'ABORTED' });
  return new Promise<FetchResult<T>>((resolve) => {
    const onAbort = () => resolve({ ok: false, error: 'ABORTED' });
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (res) => {
        signal.removeEventListener('abort', onAbort);
        resolve(res);
      },
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve({ ok: false, error: 'NETWORK' });
      },
    );
  });
}

/**
 * JSON fetch with:
 * - per-request timeout classified as TIMEOUT
 * - HTTP status classification
 * - in-flight dedupe per exact URL (shared by concurrent callers)
 * - caller-scoped AbortSignal (aborting one caller never affects other callers of a deduped request)
 */
export function fetchJson<T>(url: string, opts: FetchOptions = {}): Promise<FetchResult<T>> {
  const timeoutMs = opts.timeoutMs ?? 10000;
  let p = inflight.get(url);
  if (!p) {
    const created = rawFetch<T>(url, timeoutMs, opts.fetchImpl).finally(() => {
      if (inflight.get(url) === (created as unknown)) inflight.delete(url);
    });
    inflight.set(url, created as unknown as Promise<FetchResult<never>>);
    p = created as unknown as Promise<FetchResult<never>>;
  }
  return raceAbort(p as unknown as Promise<FetchResult<T>>, opts.signal);
}
