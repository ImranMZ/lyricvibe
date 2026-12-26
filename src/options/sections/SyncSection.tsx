import { useCallback, useEffect, useState } from 'preact/hooks';
import { OFFSET_PREFIX } from '../../core/storage';
import type { OffsetSummary } from '../../core/messaging';
import { formatOffset, rpc, splitTrackKey } from '../rpc';

/** Sync offsets: every saved per-song offset with per-row reset and a clear-all action. */
export function SyncSection() {
  const [offsets, setOffsets] = useState<OffsetSummary[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const res = await rpc({ type: 'lvx:offsets:list' });
    if (res.ok) {
      setOffsets(res.offsets ?? []);
      setError(null);
    } else {
      setOffsets((prev) => prev ?? []);
      setError(res.error ?? 'Could not load sync offsets.');
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ): void => {
      if (areaName !== 'local') return;
      if (Object.keys(changes).some((k) => k.startsWith(OFFSET_PREFIX))) void refresh();
    };
    try {
      chrome.storage.onChanged.addListener(onChanged);
    } catch {
      // ignore
    }
    return () => {
      try {
        chrome.storage.onChanged.removeListener(onChanged);
      } catch {
        // ignore
      }
    };
  }, [refresh]);

  const resetOne = useCallback(async (trackKey: string) => {
    setBusy(trackKey);
    const res = await rpc({ type: 'lvx:offsets:reset', trackKey });
    setBusy(null);
    if (res.ok) {
      setOffsets(res.offsets ?? []);
      setError(null);
    } else {
      setError(res.error ?? 'Could not reset that offset.');
    }
  }, []);

  const clearAll = useCallback(async () => {
    setBusy('*');
    const res = await rpc({ type: 'lvx:offsets:clear-all' });
    setBusy(null);
    if (res.ok) {
      setOffsets(res.offsets ?? []);
      setError(null);
    } else {
      setError(res.error ?? 'Could not clear sync offsets.');
    }
  }, []);

  const list = offsets ?? [];
  const loading = offsets === null;

  return (
    <section class="opt-section" id="sync" aria-labelledby="sync-title">
      <div class="opt-section-head">
        <div>
          <h2 id="sync-title">Sync offsets</h2>
          <p>
            Fine-tune lyrics that run early or late. Each nudge is 80 ms and is remembered per song
            on this device only.
          </p>
        </div>
        <button
          type="button"
          class="opt-btn is-danger"
          disabled={busy !== null || list.length === 0}
          onClick={() => void clearAll()}
        >
          Clear all offsets
        </button>
      </div>

      <div class="opt-note">
        <span class="opt-note-icon" aria-hidden="true">
          i
        </span>
        <div>
          <strong>How sync works:</strong> press <span class="opt-code">[</span> to move lyrics 80 ms
          earlier or <span class="opt-code">]</span> to move them 80 ms later while the overlay is
          open. Press <strong>SYNC</strong> in the overlay HUD (or reset here) to return a song to
          its automatic timing. Offsets are stored as <span class="opt-code">lvx.v2.offset.*</span>{' '}
          entries in <span class="opt-code">chrome.storage.local</span>.
        </div>
      </div>

      <div class="opt-card">
        <div class="opt-subhead">
          <h3>Saved per-song offsets</h3>
          <span class="opt-subhead-note">
            {loading ? 'Loading…' : `${list.length} song${list.length === 1 ? '' : 's'}`}
          </span>
        </div>

        {error && (
          <div class="opt-alert" role="alert" style={{ marginBottom: '12px' }}>
            {error}
          </div>
        )}

        {loading ? (
          <div class="opt-empty">Loading offsets…</div>
        ) : list.length === 0 ? (
          <div class="opt-empty">
            No per-song offsets yet. Nudge the lyrics while a song plays and it will show up here.
          </div>
        ) : (
          <div class="opt-table-wrap">
            <table class="opt-table">
              <thead>
                <tr>
                  <th scope="col">Song</th>
                  <th scope="col" class="is-num">
                    Offset
                  </th>
                  <th scope="col" style={{ textAlign: 'right' }}>
                    Action
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((entry) => {
                  const parts = splitTrackKey(entry.trackKey);
                  return (
                    <tr key={entry.trackKey}>
                      <td>
                        <div class="opt-row-title">{parts.primary}</div>
                        <div class="opt-row-sub">
                          {parts.secondary ? `${parts.secondary} · ` : ''}
                          {entry.trackKey}
                        </div>
                      </td>
                      <td class="is-num">
                        <span
                          class={entry.offsetMs > 0 ? 'opt-offset-plus' : entry.offsetMs < 0 ? 'opt-offset-minus' : ''}
                        >
                          {formatOffset(entry.offsetMs)}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          class="opt-btn is-small"
                          disabled={busy !== null}
                          onClick={() => void resetOne(entry.trackKey)}
                        >
                          {busy === entry.trackKey ? 'Resetting…' : 'Reset'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
