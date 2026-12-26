import { useCallback, useEffect, useState } from 'preact/hooks';
import type { CacheSummary } from '../../core/messaging';
import { providerLabel } from '../../core/lyrics/model';
import { rpc } from '../rpc';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  try {
    return new Date(ms).toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

/** Cache & data: cached song list with per-row delete / clear all and a privacy note. */
export function CacheSection() {
  const [cache, setCache] = useState<CacheSummary[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const res = await rpc({ type: 'lvx:cache:list' });
    if (res.ok) {
      setCache(res.cache ?? []);
      setError(null);
    } else {
      setCache((prev) => prev ?? []);
      setError(res.error ?? 'Could not load the lyrics cache.');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const removeOne = useCallback(async (trackKey: string) => {
    setBusy(trackKey);
    const res = await rpc({ type: 'lvx:cache:delete', trackKey });
    setBusy(null);
    if (res.ok) {
      setCache(res.cache ?? []);
      setError(null);
    } else {
      setError(res.error ?? 'Could not remove that cached song.');
    }
  }, []);

  const clearAll = useCallback(async () => {
    setBusy('*');
    const res = await rpc({ type: 'lvx:cache:clear' });
    setBusy(null);
    if (res.ok) {
      setCache(res.cache ?? []);
      setError(null);
    } else {
      setError(res.error ?? 'Could not clear the cache.');
    }
  }, []);

  const list = cache ?? [];
  const loading = cache === null;
  const totalBytes = list.reduce((sum, item) => sum + (Number.isFinite(item.bytes) ? item.bytes : 0), 0);

  return (
    <section class="opt-section" id="cache" aria-labelledby="cache-title">
      <div class="opt-section-head">
        <div>
          <h2 id="cache-title">Cache &amp; data</h2>
          <p>
            Fetched lyrics are cached on this device so songs start instantly and keep working when
            a lyrics service is slow or offline.
          </p>
        </div>
        <button
          type="button"
          class="opt-btn is-danger"
          disabled={busy !== null || list.length === 0}
          onClick={() => void clearAll()}
        >
          Clear all cached lyrics
        </button>
      </div>

      <div class="opt-card">
        <div class="opt-subhead">
          <h3>Cached lyrics</h3>
          <span class="opt-subhead-note">
            {loading
              ? 'Loading…'
              : `${list.length} song${list.length === 1 ? '' : 's'} · ${formatBytes(totalBytes)} on this device`}
          </span>
        </div>

        {error && (
          <div class="opt-alert" role="alert" style={{ marginBottom: '12px' }}>
            {error}
          </div>
        )}

        {loading ? (
          <div class="opt-empty">Loading cache…</div>
        ) : list.length === 0 ? (
          <div class="opt-empty">Nothing cached yet. Lyrics are stored here after a song is played.</div>
        ) : (
          <div class="opt-table-wrap">
            <table class="opt-table">
              <thead>
                <tr>
                  <th scope="col">Song</th>
                  <th scope="col">Source</th>
                  <th scope="col">Timing</th>
                  <th scope="col">Cached</th>
                  <th scope="col" class="is-num">
                    Size
                  </th>
                  <th scope="col" style={{ textAlign: 'right' }}>
                    Action
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((item) => (
                  <tr key={item.trackKey}>
                    <td>
                      <div class="opt-row-title">{item.title || item.trackKey}</div>
                      <div class="opt-row-sub">{item.artist || item.trackKey}</div>
                    </td>
                    <td>
                      <span class="opt-chip" data-kind="accent">
                        {providerLabel(item.provider)}
                      </span>
                    </td>
                    <td>
                      <span class="opt-chip" data-kind={item.synced ? 'ok' : undefined}>
                        {item.synced ? 'Synced' : 'Plain'}
                      </span>
                    </td>
                    <td>
                      <span class="opt-row-sub">{formatDate(item.cachedAt)}</span>
                    </td>
                    <td class="is-num">
                      <span class="opt-row-sub">{formatBytes(item.bytes)}</span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        class="opt-btn is-small is-danger"
                        disabled={busy !== null}
                        onClick={() => void removeOne(item.trackKey)}
                      >
                        {busy === item.trackKey ? 'Removing…' : 'Delete'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div class="opt-note">
        <span class="opt-note-icon" aria-hidden="true">
          i
        </span>
        <div>
          <strong>Stored only on this device.</strong> Settings, per-song offsets and cached lyrics
          live in <span class="opt-code">chrome.storage.local</span>; tracked “no lyrics found”
          results are kept briefly in <span class="opt-code">chrome.storage.session</span> so the
          extension does not repeatedly ask the lyrics services for a song that has none. Nothing is
          synced to an account, and clearing browser extension data removes everything.
        </div>
      </div>
    </section>
  );
}
