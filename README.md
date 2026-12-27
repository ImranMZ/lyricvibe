# Kinetic Lyrics

A premium, privacy-first synced-lyrics overlay for **YouTube Music**, **Spotify Web**, **SoundCloud**, **YouTube** and any page with a standard HTML5 `<audio>`/`<video>` element.

Kinetic Lyrics (package `lyricvibe-v2`, `2.1.0`) is a ground-up Manifest V3 rewrite of the original LyricVibe extension. It is written in strict TypeScript, ships as a small unpacked/zipable extension with a Shadow DOM overlay, self-hosted fonts, deterministic timing and no backend of its own.

- **Live demo:** <https://imranmz.github.io/lyricvibe/> — the real overlay running on a bundled 60-second demo song (English + Urdu RTL lyrics).
- **Install & auto-updates (self-hosted, no Chrome Web Store):** [docs/SELF_HOSTED.md](docs/SELF_HOSTED.md).

> Kinetic Lyrics is an independent project and is not affiliated with YouTube Music, YouTube, Spotify, SoundCloud or NetEase Cloud Music. All lyrics remain the property of their respective owners.

---

## Highlights

- **Kinetic lyric animation by default** — Wallpaper-Engine-style word-by-word reveal: each word springs in at its own timestamp, the active word sweeps a gradient with a glow, finished words settle, and slow-drifting ambient light blobs sit behind the lyrics. Entrances, exits and the ambient blobs are compositor-friendly `transform`/`opacity` animations, and everything respects reduced motion.
- **Synced lyrics with word-level karaoke** — line highlights plus per-word done / active / upcoming states, a karaoke wipe, and per-word progress driven only by compositor-friendly CSS properties.
- **15 hand-tuned themes** — Kinetic (default), Flow, Samay, Hype, Soft, Neon, Clean, Retro, Glass, Fire, Elegant, Aurora, Matrix, Vinyl and Cosmic.
- **Three renderers** — a kinetic renderer with word-by-word spring pops and ambient glow blobs, a stage renderer with deterministic per-line layouts and canvas-based text fitting, and a FLOW teleprompter rail with seven slots (five readable at any time).
- **Accurate, honest timing** — the overlay reads the media element's clock directly (or Spotify's `MediaSession` position state / DOM fallback) and interpolates with `performance.now()` between anchors. Lines activate exactly at their timestamps — there is no hidden pacing lead; any drift is corrected in the clock layer.
- **Global default offset plus per-song offsets** — a global default offset for every song (±3000 ms, in **Settings → Sync offsets**) and per-song nudges with `[` / `]` in 80 ms steps. Both are added together; the saved per-song offset is restored on reload and resettable from the HUD, popup or options page.
- **Word-level timing from NetEase YRC** — when a song has NetEase word-timed `yrc` lyrics, each word starts and ends at its real timestamp; otherwise word timing comes from a natural singing-duration estimate and never stretches across long instrumental gaps.
- **NetEase Cloud Music as the only lyrics provider** — one resolution path (search → ranked candidates → lyric lookup), preferring complete synced lines and word-level YRC timing, with a three-tier cache (memory → `storage.session` → `storage.local`), fuzzy re-matching, negative caching for "no lyrics" results, a circuit breaker and automatic retries. If NetEase has no usable lyrics the overlay shows its "No lyrics found" card; there is no fallback provider.
- **Right-to-left lyrics** — Urdu, Arabic, Persian, Hebrew and other RTL-script lines are detected per line and rendered right-to-left (`dir="rtl"`) with right-to-left word rows and a right-origin karaoke wipe. RTL text uses the bundled **Noto Nastaliq Urdu** (weight 700), a tall 1.9 line-height and no letter-spacing or uppercase transforms, overriding any theme's styling.
- **Minimal permissions** — only `activeTab`, `scripting` and `storage`. Scripts are injected only into the tab where you turn lyrics on.
- **No telemetry, no accounts, no remote fonts** — all fonts (including Noto Nastaliq Urdu) are bundled as WOFF2; settings and cached lyrics stay on your device.

---

## Supported sites

| Site | Platform id | How the track is detected | How the clock is read |
| --- | --- | --- | --- |
| YouTube Music | `ytmusic` | DOM player bar + MediaSession bridge metadata | Media element clock (+ bridge position samples) |
| YouTube | `youtube` | Video title / channel DOM + MediaSession bridge | Media element clock (+ bridge) |
| Spotify Web | `spotify` | DOM now-playing + document title parsing + MediaSession | `MediaSession` position state, DOM progress fallback, element clock |
| SoundCloud | `soundcloud` | DOM player + MediaSession bridge | Media element clock (+ bridge) |
| Any other page | `generic` | MediaSession metadata, JSON-LD `MusicRecording`, document title, `<audio>`/`<video>` | Media element clock (+ bridge) |

Turn the overlay on with the toolbar popup or `Ctrl+Shift+L` (`Command+Shift+L` on macOS). The overlay reports what it is doing in the top HUD: detecting, loading, synced, or an error card with a Retry action.

---

## Themes

Cycle with `T` / `Shift+T`, pick from the popup, or click a card in **Settings → Appearance**. All 15 themes are available in the gallery with a live sample; changes apply immediately to any open overlay.

| # | Theme | Renderer | Notes |
| --- | --- | --- | --- |
| 1 | **Kinetic** (default) | Kinetic | Word-by-word spring pops, gradient glow and drifting ambient light |
| 2 | **Samay** | Stage | Cream + vermilion, heavy Impact-style slam |
| 3 | **Flow** | FLOW rail | Calm DM Sans teleprompter, five readable slots |
| 4 | **Hype** | Stage | Stadium-sized Bebas Neue with electric lime punches |
| 5 | **Soft** | Stage | Blush pastels and rounded DM Sans — a gentle fade for ballads |
| 6 | **Neon** | Stage | Cyan/magenta glow in geometric Syne — after-dark energy |
| 7 | **Clean** | Stage | Gallery minimalism: pure white Unbounded, no noise |
| 8 | **Retro** | Stage | Arcade gold Orbitron with scanlines and a synth grid horizon |
| 9 | **Glass** | Stage | Frosted glassmorphism with soft sky highlights |
| 10 | **Fire** | Stage | Molten orange and red Impact, hard shadows |
| 11 | **Elegant** | Stage | Playfair Display serif in champagne and ink |
| 12 | **Aurora** | Stage | Northern-lights mint and violet in Syne, luminous and fluid |
| 13 | **Matrix** | Stage | Terminal green Orbitron on black — code-rain precision |
| 14 | **Vinyl** | Stage | Warm sepia playbill in Playfair Display — old-soul record sleeve |
| 15 | **Cosmic** | Stage | Deep-space purple and starlight Unbounded |

### Kinetic renderer

Kinetic places each lyric line in the shared stage layout classes over a `.lvx-kinetic` wrapper holding three ambient blobs (`.lvx-blob-1..3`) that drift slowly behind the text using `transform`/`opacity` keyframes. Each word:

- **upcoming** — dimmed and slightly shrunk;
- **active** — springs to full opacity with a lift and scale, filled with an accent → accent2 → white gradient clipped to the text, glowing while the gradient's position follows the word's progress through its own duration;
- **done** — settles to the theme foreground at rest.

Lines rise in and fade out with WAAPI, and paused seeks or late entries snap straight to the correct state without animation. With reduced motion (system preference or **Reduced motion: On**), the blobs stop animating at a steady opacity, words drop their transforms, and only a short opacity transition remains — the gradient and glow stay as a static composition.

Line and slot motion uses `transform` and `opacity`; gradients and glows are static (only the active Kinetic word's gradient sweep follows its progress). When reduced motion is requested, FLOW slot transitions are disabled, entrances/exits become short opacity fades, and Kinetic blobs freeze.

### Right-to-left lyrics

Line direction is detected from the text itself (`src/core/lyrics/script.ts`): lines whose strong letters are predominantly Arabic-script (Urdu, Arabic, Persian), Hebrew or another RTL script render right-to-left across all three renderers.

- The moment, each layer and the preview carry `dir="rtl"`, so word rows flow right-to-left and word order stays natural.
- The karaoke wipe bar grows from the right edge.
- RTL layers and words use the bundled **Noto Nastaliq Urdu** at weight 700 with `text-transform: none`, zero letter-spacing and a 1.9 line-height, overriding theme-specific tracking (Hype), uppercase tokens and italic accents (Elegant, Vinyl).
- Word timing estimates count Arabic-script base letters (ignoring diacritics and tatweel) as syllables, and Urdu/Arabic punctuation stays attached to its word.

---

## Keyboard shortcuts

Shortcuts are captured at the window level and ignored while you are typing in an input, textarea, select or contenteditable element, when a modifier key (`Ctrl`/`Alt`/`Meta`) is held, or during IME composition.

| Keys | Action |
| --- | --- |
| `T` | Next theme |
| `Shift+T` | Previous theme |
| `[` | Lyrics 80 ms earlier (saved per song) |
| `]` | Lyrics 80 ms later (saved per song) |
| `+` or `=` | Larger lyrics (font scale +0.1, 0.6–1.6) |
| `-` or `_` | Smaller lyrics (font scale −0.1) |
| `B` | Toggle see-through backdrop |
| `?` or `H` | Show/hide the shortcuts panel (also `Shift+/`) |
| `Esc` | Close the shortcuts panel if open, otherwise hide the overlay |
| `Ctrl+Shift+L` | Toggle the overlay on the current tab (rebindable at `chrome://extensions/shortcuts`) |

The HUD at the top of the overlay also offers earlier/later buttons, **SYNC** (reset this song's offset), theme cycling, help and hide.

---

## Install

Kinetic Lyrics is released **self-hosted** from GitHub — no Chrome Web Store listing and no fee. Each release publishes a manual-install zip, a signed CRX3 package and an update feed, plus the live demo at <https://imranmz.github.io/lyricvibe/>. Full instructions, policy templates and the honest browser limitations are in [docs/SELF_HOSTED.md](docs/SELF_HOSTED.md).

### From the release zip (manual install, manual updates)

1. Download `kinetic-lyrics-v2.1.0.zip` from [GitHub Releases](https://github.com/ImranMZ/lyricvibe/releases) (or `artifacts/lyricvibe-v2-v2.1.0.zip` from `npm run build:selfhosted && npm run zip`).
2. Unzip it into a folder you can keep.
3. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select the unzipped folder.

The same build works in Chromium-based browsers (Chrome 116+, Edge, Brave, Opera). To update, unzip the new release over the folder and click reload in `chrome://extensions`.

### Automatic updates (policy-managed Chrome / Edge)

The self-hosted build declares `"update_url": "https://imranmz.github.io/lyricvibe/updates.xml"` and pins the extension ID with `"key"`. Installing it through the `ExtensionInstallForcelist` browser policy (Windows registry, macOS configuration profile, Linux JSON policy) lets Chrome and Edge install the signed CRX and update it automatically from the GitHub Pages feed. See [docs/SELF_HOSTED.md](docs/SELF_HOSTED.md) for copy-paste policy snippets and why unmanaged Chrome/Edge stable on Windows and macOS cannot auto-install off-store CRX files.

### From source

```powershell
npm install
npm run build            # writes the unpacked extension to dist/
npm run build:selfhosted # same, plus key + update_url for the self-hosted channel
```

Then load `dist/` as an unpacked extension at `chrome://extensions`.

---

## Development

Requirements: **Node.js 24+** and npm (the project is developed on Windows/PowerShell but scripts are cross-platform).

| Script | What it does |
| --- | --- |
| `npm run build` | Bundle background, overlay, bridge, popup and options with esbuild; copy HTML, CSS, fonts and icons into `dist/` |
| `npm run dev` | Same build in watch mode (no minification; `NODE_ENV=development`) |
| `npm run typecheck` | `tsc --noEmit` over `src`, `tests`, `scripts` and `esbuild.mjs` |
| `npm run lint` | ESLint 9 + typescript-eslint over the same scope |
| `npm run format` | Prettier write |
| `npm run test` | Vitest unit suite (`tests/unit`) |
| `npm run test:e2e` | Build, then run the Playwright E2E suite against the unpacked extension |
| `npm run zip` | Package `dist/` into `artifacts/lyricvibe-v2-<version>.zip` using only Node built-ins |
| `npm run build:selfhosted` | Build for the self-hosted channel: same as `build`, plus `key` and `update_url` in `dist/manifest.json` |
| `npm run crx` | Sign the zip into `artifacts/kinetic-lyrics-<version>.crx` (CRX3) and verify the extension ID |
| `npm run site` | Assemble `site/` for GitHub Pages: demo + real `overlay.js` + fonts + `updates.xml` + `.crx` + `.zip` |
| `npm run demo:serve` | Serve the assembled `site/` locally at `http://127.0.0.1:4174/` |
| `npm run demo:audio` | Regenerate the deterministic demo track `demo/neon-skyline.wav` |
| `npm run keygen` | Generate `.keys/extension.pem` (gitignored) + `keys/extension-public-key.txt`; `node scripts/keygen.mjs --check` verifies they match |
| `npm run icons` | Regenerate the PNG icons in `src/assets/icons` |

### Live demo

The demo at <https://imranmz.github.io/lyricvibe/> is built from `demo/` and the production `overlay.js` bundle. `demo/demo.js` installs a tiny in-memory `chrome.*` shim (storage + runtime messaging) and serves bundled LRC lyrics for the synthetic demo track **Neon Skyline** by Kinetic Demo, so the real overlay — Kinetic animation, 15 themes, HUD, shortcuts, offsets and RTL/Urdu rendering (`T` cycles themes, try `36.8 s`) — runs on a plain static page with no extension installed.

```powershell
npm run build:selfhosted
npm run zip
npm run crx
npm run site
npm run demo:serve   # http://127.0.0.1:4174/
```

The demo page controls: click the stage or press `Space` to play/pause, drag the seek bar, and use **Lyrics on / Show lyrics** to hide and re-mount the overlay without refreshing.

### Testing

- **Unit tests (`npm run test`)** — 21 files / 354 tests covering LRC parsing (plain, enhanced word timings, multi-timestamp, offset tag, CJK, malformed input) and NetEase YRC word timings, script-direction detection (`detectDir`), Arabic-script syllable estimation, word timing estimates (YRC durations, natural singing length, gaps), line preparation (roles, layers, layouts, clear times), the global + per-song offset helper (`effectiveOffsetMs`), every clock implementation (element interpolation, MediaSession position state, Spotify DOM fallback, fallback clock, manager selection), snapshot/engine word states and `wordProgress`, the NetEase provider (search/lyric parsing, credit-line cleanup, LRC vs YRC selection, duration ranking, candidate scoring), queries, fuzzy cache rescue, negative cache, apiFetch error classification, circuit breaker, orchestrator (NetEase-only resolution, misses, degraded breaker, detect deadline), legacy cache purge and settings migration, fake-LRC calibration helper, normalization, messaging guards, storage, canvas fitting, and overlay detection/bridge/keyboard behavior.
- **E2E tests (`npm run test:e2e`)** — Playwright (`tests/e2e/*.spec.ts`) launches a fresh persistent Chromium profile with the built extension loaded unpacked and runs a local fixture server (`tests/fixtures/server.mjs` on `127.0.0.1:4173`) that serves `tests/fixtures/player.html` and `tests/fixtures/tone-60s.wav` (a generated 60-second local tone). The page is opened with `?lvxTest=1`; when the background sees that flag it reads the lyrics payload from `chrome.storage.local['lvx.v2.testLyrics']` instead of calling any network service. The fixture payload is labelled `NetEase`. The suite verifies:
  - activation starts on the Kinetic theme with three ambient blobs, and each fixture line becomes active within 150 ms of its timestamp (no lead; `EXPECTED_LEAD_MS = 0`);
  - pausing freezes the rendered line, word states, word progress and media time;
  - a paused seek jumps straight to the right line (snap styles, no entrance animation, no leftover moments);
  - `[` / `]` nudge and persist the per-song offset, restore it after page reload, and the HUD **SYNC** button clears it;
  - `T` / `Shift+T` cycle Kinetic → Samay → Flow and back, updating `data-theme` / `data-renderer`; FLOW renders seven slots with exactly five readable (center + two on each side) and the expected word states;
  - `B`, `+` / `=` and `-` update settings and survive a reload;
  - Kinetic: the active word shows its gradient, glow and transform, word 0 settles as word 1 becomes active, and during playback each word activates at its own timestamp (7.0 / 7.3 / 7.6 / 7.9 s on the fixture line) within 150 ms; under reduced motion the blobs stop, drop to 0.45 opacity and words lose their transforms while the gradient remains;
  - Urdu lyrics (`دل کی بات`, …) render right-to-left in Kinetic, Samay and Flow: `dir="rtl"` on the moment, layers and rows, right-to-left word positions, Noto Nastaliq Urdu, zero letter-spacing, no uppercase transform, 1.9 line-height, a right-origin wipe bar, and an RTL next-line preview;
  - the popup reflects state and drives toggle, theme select (default Kinetic), offset nudges, reset, and the options Sync offsets list;
  - hiding the overlay and turning it back on within the same page (popup off → on, HUD close, `Esc`) remounts a single `#lvx-host` with synced lyrics and no page reload;
  - options controls (font size, progress bar, next-line preview, reduced motion, see-through, theme gallery, the global default offset input with −80/+80 buttons, clamping to ±3000 ms and rounding, and the NetEase-only sources section with no toggle) update an active overlay live, persist across an options reload, and show the empty Sync/Cache states;
  - MediaSession metadata published before the overlay subscribes still reaches the overlay via the bridge heartbeat.

  **Test-only manifest tweak:** the production manifest keeps its minimal host permissions, so `npm run test:e2e` copies `dist/` to a temporary directory and adds `http://127.0.0.1/*` to `host_permissions` only in that copy. Production builds are untouched. If Chromium is not installed yet, run `npx playwright install chromium` once.

- **Manual QA matrix (per release)** — browser coverage (Chrome stable, Edge, Brave), platforms (YouTube Music desktop + video, Spotify Web, SoundCloud, plain YouTube, generic `<video>` page) and scenarios: first activation, automatic track change, pause/seek mid-song, playback rate 1.5×, fullscreen on YouTube Music, browser zoom 80–150%, multiple tabs with independent sessions, extension reload/re-enable, service worker idle > 60 s, offline start with warm cache, API outage, no-lyrics song, instrumental, track end, Urdu/Arabic lyrics, `Esc` vs popup hide, and shortcuts while typing in a page search box.

---

## Project structure

```text
lyricvibe-v2/
├─ esbuild.mjs                 # bundling + manifest generation + static/font/icon copy
├─ .keys/                       # local signing key (gitignored, never commit)
├─ keys/extension-public-key.txt # committed public key → stable extension ID
├─ scripts/
│  ├─ gen-icons.mjs            # PNG icon generator (pure Node)
│  ├─ gen-fixture.mjs          # generates tests/fixtures/tone-60s.wav
│  ├─ keygen.mjs               # RSA key pair generation / --check verification
│  ├─ crx.mjs                  # CRX3 signing + extension ID verification
│  ├─ build-site.mjs           # assembles site/ (demo + overlay + updates.xml + packages)
│  ├─ gen-demo-audio.mjs       # generates demo/neon-skyline.wav
│  ├─ serve-site.mjs           # local static server for site/
│  ├─ lib/extension-id.mjs     # Chrome extension ID derivation
│  └─ zip.mjs                  # artifacts/lyricvibe-v2-<version>.zip (pure Node ZIP writer)
├─ demo/                       # live demo page (index.html, demo.css, demo.js, neon-skyline.wav)
├─ src/
│  ├─ background/              # MV3 service worker
│  │  ├─ index.ts              # session lifecycle, toggle, popup RPC, commands, message routing, legacy cache purge on ready
│  │  ├─ orchestrator.ts       # cache → negative cache → NetEase → persist (single provider, no fallback)
│  │  ├─ providers/            # netease (search + lyric v1 + YRC selection), apiFetch (timeouts/retries/classification), scoring, queries
│  │  ├─ health.ts             # circuit breaker
│  │  ├─ session.ts            # per-tab session store (chrome.storage.session)
│  │  └─ inject.ts             # scripting.executeScript helpers + tab messaging
│  ├─ bridge/index.ts          # MAIN-world MediaSession bridge (posts versioned snapshots; no commands accepted)
│  ├─ core/                    # shared, DOM-free logic
│  │  ├─ lyrics/               # lrc (LRC + YRC), wordTiming, prepare (roles/layers/layouts), script (RTL detection), fakeLrc, model
│  │  ├─ sync/                 # elementClock, positionClock, spotifyDomClock, fallbackClock, clockManager, engine, lead (offset sum)
│  │  ├─ cache/                # lyricsCache (3 tiers, LRU), negativeCache
│  │  ├─ track/                # hints + normalization/track keys
│  │  ├─ storage.ts            # settings (incl. defaultOffsetMs), offsets, source migration purge, keys + guards
│  │  ├─ messaging.ts          # typed message guards
│  │  ├─ themes.ts / platform.ts
│  ├─ overlay/                 # ISOLATED-world content script
│  │  ├─ index.ts / app.ts     # lifecycle, clock + bridge wiring, render loop, keyboard actions
│  │  ├─ detect/               # platform hints: ytmusic, youtube, spotify, soundcloud, generic, parseTitle
│  │  ├─ dom/                  # shadow host/shell, constructed stylesheet, fullscreen keeper
│  │  ├─ render/               # KineticRenderer, StageRenderer, FlowRenderer, fit (canvas), wordSpans (RTL-aware)
│  │  ├─ themes/               # tokens (15 themes, kinetic default, RTL font tokens), motion presets, stage/flow/kinetic/hud CSS, font loader
│  │  ├─ ui/                   # hud, shortcutsPanel, errorCard, progress, preview
│  │  ├─ bridgeBus.ts / settings.ts / keyboard.ts
│  ├─ popup/                   # Preact popup (index.html, main.tsx, styles.css)
│  ├─ options/                 # Preact options page (main.tsx + sections/*)
│  └─ assets/icons/            # generated PNG icons
├─ tests/
│  ├─ unit/                    # Vitest (node environment)
│  ├─ e2e/                     # Playwright specs + helpers (fixture, extension, kinetic-rtl)
│  └─ fixtures/                # player.html, server.mjs, tone-60s.wav
├─ docs/                       # PRIVACY.md, SELF_HOSTED.md, STORE_CHECKLIST.md
├─ playwright.config.ts / vitest.config.ts / eslint.config.js / tsconfig.json
└─ .github/workflows/
   ├─ ci.yml                   # CI: typecheck, lint, unit tests, build+zip, E2E
   └─ release.yml              # Tag v*: tests, signed CRX, Pages deploy, GitHub Release
```

### How it fits together

1. **Toggle** — the popup, the `Ctrl+Shift+L` command or the background RPC activates a tab. The background injects `bridge.js` into the page's MAIN world and `overlay.js` into the ISOLATED world, and records the tab as active in the session store. Re-injection replaces any previous overlay instance (and clears stale hosts left by an orphaned script), so hiding the overlay with the HUD close button, `Esc` or the popup toggle and then turning it back on works immediately without refreshing the page.
2. **Detection** — the overlay collects track hints from platform-specific DOM adapters, the document title, MediaSession metadata and the bridge, debounces changes, and reports track changes to the background.
3. **Lyrics resolution** — the background canonicalizes the track into a `trackKey` (`artist|title`), serves from cache when possible, otherwise queries NetEase Cloud Music: up to four cleaned queries against `/api/cloudsearch/pc` (songs only, 12 results each, at most 12 distinct songs collected), candidates ranked with the shared scorer plus a duration-proximity preference, then `/api/song/lyric/v1` for the best few until one returns usable lyrics. NetEase credit lines (text and JSON metadata), instrumental placeholders and synthetic uniformly-spaced timestamps are stripped. When NetEase returns both `lrc` and `yrc`, the word-timed YRC is preferred if it is real and covers at least half of the LRC lines; otherwise the LRC is used. Results are stored in the cache. "No lyrics" outcomes show the "No lyrics found" card and are negatively cached briefly; API failures trigger automatic retries and trip the NetEase circuit breaker. On upgrade from an earlier build, `lvx.v2.sourceMigration` triggers a one-time purge of cached lyrics and negative entries left by the removed providers.
4. **Clock** — the overlay aggregates MediaSession position samples, the primary media element's own clock (anchors on play/pause/seek/rate and a 250 ms sanity check, interpolating with `performance.now()`), Spotify's DOM progress as a fallback, and a last-resort fallback clock. Large drift snaps; small drift is absorbed by the clock.
5. **Rendering** — on each animation frame while playing (and once on any state change while paused) the overlay builds a `SyncSnapshot` (line index, word states, per-word progress, karaoke wipe, duration) and updates the active renderer. Steady-state updates only toggle classes and set CSS custom properties; entrances/exits use WAAPI `transform`/`opacity` animations. Seeks, non-sequential jumps and late entries (first line appearing after 120 ms, or a sequential jump of more than 700 ms) snap straight to the final state with no entrance animation and previous moments removed immediately.
6. **Timing & offsets** — there is no hidden pacing lead and no theme bias: a line becomes active when `lyricTime >= line.startMs`, where `lyricTime = trackTime − (defaultOffsetMs + offsetMs)`. Positive offsets show lyrics later, negative offsets earlier; both default to 0. A `[offset:±ms]` tag inside an LRC file keeps its standard meaning (positive makes lyrics appear earlier). For word timing, explicit YRC/enhanced-LRC timestamps are used as-is (a YRC word's own duration sets its end, bounded by the next word's start). Otherwise tokens share a natural singing duration estimated per word as `clamp(300 ms + 230 ms × syllables, 300, 2400)` ms, capped by the available gap between lines so words never stretch across long silences. A line clears at `min(nextLineStart, max(start + 400 ms, lastWordEnd + 500 ms))`.
7. **Settings & offsets** — all contexts subscribe to `chrome.storage.onChanged`, so any change made in the popup or options page applies live to an open overlay, even in a background tab. The global default offset lives in settings; per-song offsets are stored per `trackKey` and added on top of it.

### Storage keys

All keys are namespaced `lvx.v2.`:

| Key | Area | Contents |
| --- | --- | --- |
| `lvx.v2.settings` | `local` | `{ version: 2, theme, fontSizeScale, seeThrough, reducedMotion, hudAutoHideMs, showProgressBar, showPreview, defaultOffsetMs }` |
| `lvx.v2.offset.<trackKey>` | `local` | Per-song sync offset in milliseconds (removed when reset) |
| `lvx.v2.cache.<trackKey>` | `local` (+ `session` tier, memory tier) | Cached lyrics entry (raw synced/plain text, metadata, timestamps) |
| `lvx.v2.neg` | `session` | Temporary "no lyrics" markers (5 minute TTL) |
| `lvx.v2.sessions` | `session` | Per-tab session registry (active flag, status, track, hints) |
| `lvx.v2.migrated` | `local` | Marker for the one-shot v1 → v2 settings/offset migration |
| `lvx.v2.sourceMigration` | `local` | Marker for the one-shot purge of legacy cached lyrics/negative entries after going NetEase-only |
| `lvx.v2.testLyrics` | `local` | Only used by the E2E fixture hook (`?lvxTest=1`) |

The v1 keys (`lvxTheme`, `lvxFontScale`, `lvxLiteMode`, `lvxOffset:*`) are read once during migration and never deleted.

---

## Permissions & privacy

- `activeTab` + `scripting` — inject the overlay and bridge into the tab where you explicitly turn lyrics on (popup click, shortcut, or toolbar command).
- `storage` — settings, offsets, cache and session state on your device.
- Host permissions for `music.youtube.com`, `www.youtube.com`, `open.spotify.com`, `soundcloud.com` — let the overlay reach those sites when activated from the popup/shortcut. Host permission for `music.163.com` — the only network destination the extension contacts: NetEase Cloud Music search and lyric endpoints receiving the current track's title, artist, album and duration over HTTPS.
- No analytics, no ads, no accounts, no remote code, no remote fonts. See [docs/PRIVACY.md](docs/PRIVACY.md) for the full policy and the in-app **Settings → About & privacy** section for the same summary.

---

## Credits & third-party services

- Lyrics data: [NetEase Cloud Music](https://music.163.com) (the only lyrics provider). Kinetic Lyrics is not endorsed by or affiliated with NetEase.
- Fonts: Bebas Neue, DM Sans, Syne, Unbounded, Orbitron, Playfair Display and Noto Nastaliq Urdu, bundled from their `@fontsource` packages under the SIL Open Font License 1.1.
- Icons and fixture audio are generated by the scripts in `scripts/` with no external dependencies.

## License

No license file is included in this repository. All rights reserved by the author unless a license is added.
