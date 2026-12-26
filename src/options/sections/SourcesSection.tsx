import { Toggle, type SectionProps } from './Appearance';

/** Lyrics sources: which external lyric lookup services LyricVibe may contact. */
export function SourcesSection({ settings, onSave }: SectionProps) {
  return (
    <section class="opt-section" id="sources" aria-labelledby="sources-title">
      <div class="opt-section-head">
        <div>
          <h2 id="sources-title">Lyrics sources</h2>
          <p>
            Lookups always try LRCLIB first and fall back to lyrics.ovh for plain text. NetEase Cloud
            Music can sit between them to supply synced lyrics that LRCLIB does not have.
          </p>
        </div>
      </div>

      <div class="opt-card opt-stack">
        <Toggle
          id="opt-netease"
          label="NetEase Cloud Music fallback"
          hint="If LRCLIB has no match, look for synced or plain lyrics on NetEase Cloud Music before falling back to lyrics.ovh. The track title, artist and album are sent to music.163.com; results are cached and protected by the same circuit breaker as the other sources."
          checked={settings.neteaseEnabled}
          onChange={(v) => onSave({ neteaseEnabled: v })}
        />
      </div>

      <div class="opt-note">
        <span class="opt-note-icon" aria-hidden="true">
          i
        </span>
        <div>
          <strong>Optional third source.</strong> Turning NetEase off makes no requests to
          music.163.com; LRCLIB and lyrics.ovh keep working exactly as before. Songs already cached
          from NetEase stay available until you clear the cache in Cache &amp; data.
        </div>
      </div>
    </section>
  );
}
