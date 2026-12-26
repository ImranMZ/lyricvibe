const LRCLIB_URL = 'https://lrclib.net';
const LYRICS_OVH_URL = 'https://lyrics.ovh';
const NETEASE_URL = 'https://music.163.com';
const REPO_URL = 'https://github.com/ImranMZ/lyricvibe';

function version(): string {
  try {
    return chrome.runtime.getManifest().version;
  } catch {
    return '2.0.0';
  }
}

/** About & privacy: version, plain-language privacy summary matching docs/PRIVACY.md and links. */
export function AboutSection() {
  return (
    <section class="opt-section" id="about" aria-labelledby="about-title">
      <div class="opt-section-head">
        <div>
          <h2 id="about-title">About &amp; privacy</h2>
          <p>LyricVibe adds a synced lyric overlay to the music and video sites you already use.</p>
        </div>
        <span class="opt-version-pill">Version {version()}</span>
      </div>

      <div class="opt-card opt-stack">
        <div class="opt-about-grid">
          <div class="opt-about-tile">
            <h4>No account, no telemetry</h4>
            <p>
              LyricVibe has no sign-in, no analytics, no ads and no tracking. Nothing about your
              listening or browsing is sent anywhere except the lyrics lookup described below.
            </p>
          </div>
          <div class="opt-about-tile">
            <h4>Lyrics lookups</h4>
            <p>
              When a song is detected, the track title, artist, album and duration are sent to{' '}
              <a href={LRCLIB_URL} target="_blank" rel="noreferrer noopener">
                LRCLIB
              </a>{' '}
              and, if needed,{' '}
              <a href={NETEASE_URL} target="_blank" rel="noreferrer noopener">
                NetEase Cloud Music
              </a>{' '}
              (when enabled in Lyrics sources) and{' '}
              <a href={LYRICS_OVH_URL} target="_blank" rel="noreferrer noopener">
                lyrics.ovh
              </a>{' '}
              over HTTPS to find lyrics. Only those three lyric services are contacted — no other
              network requests are made.
            </p>
          </div>
          <div class="opt-about-tile">
            <h4>Stored on this device only</h4>
            <p>
              Settings, per-song sync offsets and cached lyrics are kept in{' '}
              <span class="opt-code">chrome.storage.local</span>; temporary “no lyrics” markers and
              session status live in <span class="opt-code">chrome.storage.session</span>. Nothing
              leaves your browser, and clearing extension data removes it all.
            </p>
          </div>
          <div class="opt-about-tile">
            <h4>Minimal permissions</h4>
            <p>
              LyricVibe asks for <span class="opt-code">activeTab</span>,{' '}
              <span class="opt-code">scripting</span> and <span class="opt-code">storage</span>.
              Overlay scripts are injected only into the tab where you turn lyrics on, and fonts are
              bundled with the extension.
            </p>
          </div>
        </div>

        <div class="opt-divider" />

        <div class="opt-about-links">
          <a class="opt-btn" href={LRCLIB_URL} target="_blank" rel="noreferrer noopener">
            LRCLIB ↗
          </a>
          <a class="opt-btn" href={LYRICS_OVH_URL} target="_blank" rel="noreferrer noopener">
            lyrics.ovh ↗
          </a>
          <a class="opt-btn" href={NETEASE_URL} target="_blank" rel="noreferrer noopener">
            NetEase Cloud Music ↗
          </a>
          <a class="opt-btn" href={REPO_URL} target="_blank" rel="noreferrer noopener">
            Source &amp; privacy policy ↗
          </a>
        </div>

        <p class="opt-field-hint" style={{ margin: 0 }}>
          LyricVibe is an independent extension and is not affiliated with YouTube Music, Spotify,
          SoundCloud or YouTube. All lyrics remain the property of their respective owners.
        </p>
      </div>
    </section>
  );
}
