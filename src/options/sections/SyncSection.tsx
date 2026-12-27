import { useCallback, useEffect, useState } from 'preact/hooks';
import { MAX_DEFAULT_OFFSET_MS, OFFSET_PREFIX } from '../../core/storage';
import type { OffsetSummary } from '../../core/messaging';
import { formatOffset, rpc, splitTrackKey } from '../rpc';
import type { SectionProps } from './Appearance';

/**
 * Sync offsets: a global default offset for every song (±3000 ms), plus every saved per-song
 * offset with per-row reset and a clear-all action.
 */
export function SyncSection({ settings, onSave }: SectionProps) {
  const [offsets, setOffsets] = useState<OffsetSummary[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offsetDraft, setOffsetDraft] = useState(String(settings.defaultOffsetMs));

  useEffect(() => {
    setOffsetDraft(String(settings.defaultOffsetMs));
  }, [settings.defaultOffsetMs]);

  const commitDefaultOffset = useCallback(
    (raw: string | number) => {
      const n = typeof raw === 'number' ? raw : parseFloat(raw);
      if (!Number.isFinite(n)) {
        setOffsetDraft(String(settings.defaultOffsetMs));
        return;
      }
      const next = Math.min(
        MAX_DEFAULT_OFFSET_MS,
        Math.max(-MAX_DEFAULT_OFFSET_MS, Math.round(n)),
      );
      setOffsetDraft(String(next));
      if (next !== settings.defaultOffsetMs) onSave({ defaultOffsetMs: next });
    },
    [settings.defaultOffsetMs, onSave],
  );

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
            Fine-tune lyrics that run early or late. Lines appear exactly at their timestamps by
            default; add a global default offset below or nudge a single song by 80 ms while it
            plays.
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

      <div class="opt-card opt-stack">
        <div class="opt-field-row">
          <div>
            <label class="opt-field-label" for="opt-default-offset">
              Default lyric offset (all songs)
            </label>
            <div class="opt-field-hint">
              Added to every song's timestamps before its per-song nudge. Positive values show
              lyrics later, negative values earlier. Range ±{MAX_DEFAULT_OFFSET_MS} ms; 0 means no
              extra offset.
            </div>
          </div>
          <div class="opt-offset-control">
            <button
              type="button"
              class="opt-btn is-small"
              aria-label="Default offset 80 milliseconds earlier"
              onClick={() => commitDefaultOffset(settings.defaultOffsetMs - 80)}
            >
              −80
            </button>
            <input
              id="opt-default-offset"
              class="opt-input"
              type="number"
              min={-MAX_DEFAULT_OFFSET_MS}
              max={MAX_DEFAULT_OFFSET_MS}
              step={10}
              value={offsetDraft}
              aria-label="Default lyric offset in milliseconds"
              onInput={(e) => setOffsetDraft((e.currentTarget as HTMLInputElement).value)}
              onChange={(e) => commitDefaultOffset((e.currentTarget as HTMLInputElement).value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
              }}
            />
            <span class="opt-offset-unit">ms</span>
            <button
              type="button"
              class="opt-btn is-small"
              aria-label="Default offset 80 milliseconds later"
              onClick={() => commitDefaultOffset(settings.defaultOffsetMs + 80)}
            >
              +80
            </button>
          </div>
        </div>
      </div>

      <div class="opt-note">
        <span class="opt-note-icon" aria-hidden="true">
          i
        </span>
        <div>
          <strong>How sync works:</strong> press <span class="opt-code">[</span> to move lyrics 80 ms
          earlier or <span class="opt-code">]</span> to move them 80 ms later while the overlay is
          open. Press <strong>SYNC</strong> in the overlay HUD (or reset here) to return a song to
          its automatic timing. Per-song offsets are stored as{' '}
          <span class="opt-code">lvx.v2.offset.*</span> entries in{' '}
          <span class="opt-code">chrome.storage.local</span>; the default offset lives in the
          settings record.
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
