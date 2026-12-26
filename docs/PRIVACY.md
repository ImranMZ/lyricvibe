# LyricVibe Privacy Policy

**Last updated: 27 December 2026**

LyricVibe is a browser extension that displays synced lyrics over music and video pages. This policy describes what the extension does with information when you install and use it. It is written in plain language to match the **Settings → About & privacy** summary inside the extension.

## The short version

- LyricVibe has **no accounts, no telemetry, no analytics, no ads and no tracking**.
- It has **no backend server of its own**. Nothing is sent anywhere except the lyrics lookup services described below.
- Settings, per-song offsets and cached lyrics are stored **only on your device** in the browser's extension storage.
- The only network requests the extension makes are HTTPS lookups of lyrics from **LRCLIB**, optionally **NetEase Cloud Music** (enabled by default, can be turned off in **Settings → Lyrics sources**), and **lyrics.ovh**, carrying the track's title, artist, album and duration.

## Information the extension handles

### 1. Track information sent to lyrics services

When you turn the overlay on and a song is detected, LyricVibe sends the track's **title, artist name, album name and duration** to:

- **LRCLIB** — `https://lrclib.net/api/*` (always tried first)
- **NetEase Cloud Music** — `https://music.163.com/api/cloudsearch/pc` and `https://music.163.com/api/song/lyric` (only queried when **Settings → Lyrics sources → NetEase Cloud Music fallback** is on, which is the default; tried after LRCLIB when LRCLIB has no lyrics)
- **lyrics.ovh** — `https://api.lyrics.ovh/v1/{artist}/{title}` (only used as a fallback when LRCLIB and NetEase have no lyrics)

These requests are made over HTTPS to search for lyrics matching the current song. They are the only outbound network requests the extension performs (besides opening documentation/source links that you click yourself). Each service receives the request along with standard connection data such as your IP address; their handling of that data is governed by their own practices, not by this extension. If you turn off the NetEase fallback, the extension makes no requests to `music.163.com`.

Lyrics results are **not** sent to any other party.

### 2. Page information read on your active tab

Only after you explicitly activate the overlay on a tab (toolbar popup, `Ctrl+Shift+L` shortcut, or browser command), the extension injects two small scripts into that tab:

- A **MAIN-world bridge** that reads the public `navigator.mediaSession` metadata (title, artist, album, artwork) and playback position state, and posts it to the overlay. It does not accept commands from the page.
- The **overlay content script**, which reads the page's DOM to detect the current track (player bar text, page title, JSON-LD music metadata, media elements) and to read the clock of the active `<audio>`/`<video>` element (current time, duration, play/pause/seek/rate). It renders the overlay in a Shadow DOM host appended to the page.

This information is used locally to find lyrics for the current song and to keep them in time. It is not logged, stored as browsing history, or transmitted to the developer. The only part sent off the device is the track metadata described in section 1.

### 3. Information stored on your device

LyricVibe uses `chrome.storage.local` and `chrome.storage.session` (namespaced with `lvx.v2.`):

| Storage key | Area | What it holds |
| --- | --- | --- |
| `lvx.v2.settings` | local | Theme, lyric font size, see-through mode, reduced-motion preference, HUD auto-hide time, progress bar and next-line preview toggles, and the NetEase Cloud Music fallback toggle |
| `lvx.v2.offset.<trackKey>` | local | Per-song sync offset in milliseconds that you set with `[` / `]` or the popup |
| `lvx.v2.cache.<trackKey>` | local | Cached lyrics text and basic track metadata so songs start instantly and work offline (LRU, up to 500 entries) |
| `lvx.v2.migrated` | local | Marker showing legacy v1 settings were copied once |
| `lvx.v2.neg` | session | Temporary "no lyrics found" markers (5-minute expiry) to avoid repeated lookups |
| `lvx.v2.sessions` | session | Per-tab overlay status (active flag, status text, current track) until the browser session ends |

Lyrics cached in `storage.local` include lyrics text returned by the lyrics services. You can delete cached lyrics and per-song offsets at any time from **Settings → Cache & data** and **Settings → Sync offsets**.

### 4. Test hook

The build includes a fixture hook for the automated end-to-end test suite: when a tab's URL contains `?lvxTest=1`, the background worker reads `lvx.v2.testLyrics` from local storage instead of contacting the lyrics services. This key is only written by the test harness on a temporary test profile. Normal browsing never uses it.

## What the extension never does

- No analytics, crash reporting, telemetry, fingerprinting, advertising or tracking pixels.
- No developer-operated server, no cloud sync, no account or sign-in.
- No selling, renting, sharing or transferring of data to third parties.
- No collection of browsing history, keystrokes, form data, passwords, page content or media files beyond what is needed locally to detect the current song and time the overlay.
- No remote code, no eval of remote scripts, and no remote fonts. All fonts (Bebas Neue, DM Sans, Syne, Unbounded, Orbitron, Playfair Display) are bundled inside the extension package.
- No modification of the page's player, audio, or playback state. The overlay is visual only and removes its host element when turned off.

## Permissions explained

| Permission | Why it is needed |
| --- | --- |
| `activeTab` | Lets the extension act on the tab you are viewing when you click the popup or use the toggle command/shortcut |
| `scripting` | Injects the overlay and MediaSession bridge into the tab where you turn lyrics on |
| `storage` | Saves settings, per-song offsets, lyrics cache and per-tab session state |
| `https://lrclib.net/*`, `https://api.lyrics.ovh/*`, `https://music.163.com/*` | Fetch lyrics from LRCLIB, the optional NetEase Cloud Music fallback and lyrics.ovh |
| `https://music.youtube.com/*`, `https://www.youtube.com/*`, `https://open.spotify.com/*`, `https://soundcloud.com/*` | Allow the overlay to be injected into these supported music/video sites when you activate it |

## Data retention and deletion

All data is kept locally until you remove it:

- **Settings and offsets** — clear them in the options page (e.g., **Clear all offsets**) or remove the extension.
- **Cached lyrics** — use **Clear all cached lyrics** in Settings or delete individual entries.
- **Session data** — cleared automatically when the browser session ends.
- **Everything** — uninstalling LyricVibe or clearing the extension's data in your browser removes all locally stored items. Cached lyrics are re-fetched from the lyrics services the next time a song needs them.

Because the developer never receives your data, there is no developer-side copy to request or delete.

## Third-party services

- [LRCLIB](https://lrclib.net) — community lyrics database.
- [NetEase Cloud Music](https://music.163.com) — optional synced/plain lyrics fallback (can be disabled in Settings → Lyrics sources).
- [lyrics.ovh](https://lyrics.ovh) — fallback plain-lyrics API.

Your requests to those services are subject to their own privacy practices. LyricVibe is not affiliated with or endorsed by LRCLIB, NetEase Cloud Music, lyrics.ovh, YouTube Music, YouTube, Spotify or SoundCloud. All lyrics remain the property of their respective owners.

## Children's privacy

LyricVibe does not knowingly collect personal information from anyone, including children under 13. The extension collects no personal data for the developer.

## Your privacy rights

Data protection laws such as the GDPR and CCPA give rights over personal data held by a company. The developer of LyricVibe holds no personal data about you: nothing is transmitted to or stored by the developer. Settings and cached lyrics remain under your control on your own device.

## Changes to this policy

If a future version of LyricVibe changes how it handles data (for example, adds an optional online feature), this policy will be updated before or when that change ships, and the "Last updated" date above will change. Material changes will also be reflected in the extension's About & privacy section.

## Contact

Questions about this policy or the extension can be raised through the project's issue tracker: <https://github.com/ImranMZ/lyricvibe>.
