/** Lyrics sources: Kinetic Lyrics sources every lyric from NetEase Cloud Music. */
export function SourcesSection() {
  return (
    <section class="opt-section" id="sources" aria-labelledby="sources-title">
      <div class="opt-section-head">
        <div>
          <h2 id="sources-title">Lyrics sources</h2>
          <p>
            Kinetic Lyrics looks up lyrics for the detected song on NetEase Cloud Music, including
            word-level timing when the song has it.
          </p>
        </div>
      </div>

      <div class="opt-card opt-stack">
        <div class="opt-field-row">
          <div>
            <div class="opt-field-label">NetEase Cloud Music</div>
            <div class="opt-field-hint">
              The only lyrics provider. When a song is detected, its title, artist, album and
              duration are sent over HTTPS to <span class="opt-code">music.163.com</span> to search
              for a matching entry and fetch its lyrics (preferring synced lines and word-level
              YRC timing). Results are cached on this device, and repeated API failures are
              throttled by a circuit breaker.
            </div>
          </div>
          <span class="theme-badge">Always on</span>
        </div>
      </div>

      <div class="opt-note">
        <span class="opt-note-icon" aria-hidden="true">
          i
        </span>
        <div>
          <strong>No other lyric services are contacted.</strong> LRCLIB and lyrics.ovh have been
          removed. If NetEase has no usable lyrics for a song, the overlay shows a “No lyrics
          found” card instead of falling back to another source. Clear cached lookups any time in
          Cache &amp; data.
        </div>
      </div>
    </section>
  );
}
