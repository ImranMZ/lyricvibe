# LyricVibe v2

A premium, privacy-first synced-lyrics overlay for **YouTube Music**, **Spotify Web**, **SoundCloud**, **YouTube** and any page with a standard HTML5 `<audio>`/`<video>` element.

LyricVibe v2 is a ground-up Manifest V3 rewrite of the original LyricVibe extension. It is written in strict TypeScript, ships as a small unpacked/zipable extension with a Shadow DOM overlay, self-hosted fonts, deterministic timing and no backend of its own.

> LyricVibe is an independent project and is not affiliated with YouTube Music, YouTube, Spotify, SoundCloud, LRCLIB, NetEase Cloud Music or lyrics.ovh. All lyrics remain the property of their respective owners.

---

## Highlights

- **Synced (LRC) lyrics with word-level karaoke** — line highlights plus per-word done / active / upcoming states and a karaoke wipe driven only by compositor-friendly CSS properties.
- **14 hand-tuned themes** — cream-on-vermilion Samay, teleprompter Flow, stadium Hype, Soft, Neon, Clean, Retro, Glass, Fire, Elegant, Aurora, Matrix, Vinyl and Cosmic.
- **Two renderers** — a stage renderer with deterministic per-line layouts and canvas-based text fitting, and a FLOW teleprompter rail with seven slots (five readable at any time).
- **Accurate, honest timing** — the overlay reads the media element's clock directly (or Spotify's `MediaSession` position state / DOM fallback), interpolates with `performance.now()` between anchors, and derives a deterministic look-ahead lead from the song's line spacing and word density.
- **Per-song sync offsets** — nudge lyrics with `[` / `]` in 80 ms steps, stored per track, restored on reload, and resettable from the HUD, popup or options page.
- **Fast, private lyrics resolution** — LRCLIB first, optional NetEase Cloud Music (on by default, toggle in **Settings → Lyrics sources**) for extra synced lyrics, lyrics.ovh as a plain-text fallback, a three-tier cache (memory → `storage.session` → `storage.local`), fuzzy re-matching, negative caching for "no lyrics" results, circuit breakers and automatic retries.
- **Minimal permissions** — only `activeTab`, `scripting` and `storage`. Scripts are injected only into the tab where you turn lyrics on.
- **No telemetry, no accounts, no remote fonts** — all fonts are bundled as WOFF2; settings and cached lyrics stay on your device.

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

Cycle with `T` / `Shift+T`, pick from the popup, or click a card in **Settings → Appearance**. All 14 themes are available in the gallery with a live sample; changes apply immediately to any open overlay.

| # | Theme | Renderer | Notes |
| --- | --- | --- | --- |
| 1 | **Samay** (default) | Stage | Cream + vermilion, heavy Impact-style slam |
| 2 | **Flow** | FLOW rail | Calm DM Sans teleprompter, five readable slots |
| 3 | **Hype** | Stage | Stadium-sized Bebas Neue with electric lime punches |
| 4 | **Soft** | Stage | Blush pastels and rounded DM Sans — a gentle fade for ballads |
| 5 | **Neon** | Stage | Cyan/magenta glow in geometric Syne — after-dark energy |
| 6 | **Clean** | Stage | Gallery minimalism: pure white Unbounded, no noise |
| 7 | **Retro** | Stage | Arcade gold Orbitron with scanlines and a synth grid horizon |
| 8 | **Glass** | Stage | Frosted glassmorphism with soft sky highlights |
| 9 | **Fire** | Stage | Molten orange and red Impact, hard shadows |
| 10 | **Elegant** | Stage | Playfair Display serif in champagne and ink |
| 11 | **Aurora** | Stage | Northern-lights mint and violet in Syne, luminous and fluid |
| 12 | **Matrix** | Stage | Terminal green Orbitron on black — code-rain precision |
| 13 | **Vinyl** | Stage | Warm sepia playbill in Playfair Display — old-soul record sleeve |
| 14 | **Cosmic** | Stage | Deep-space purple and starlight Unbounded |

Theme motion presets only animate `transform` and `opacity` (no layout-affecting properties). When the system requests reduced motion — or **Reduced motion** is forced **On** in Settings — entrances/exits become short opacity fades and FLOW slot transitions are disabled.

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

### From the packaged zip

1. Run `npm install` and `npm run zip` (or use the `artifacts/lyricvibe-v2-v2.0.0.zip` produced by CI).
2. Unzip it into a folder you can keep.
3. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select the unzipped folder.

The same build works in Chromium-based browsers (Chrome 116+, Edge, Brave, Opera).

### From source

```powershell
npm install
npm run build      # writes the unpacked extension to dist/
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
| `npm run icons` | Regenerate the PNG icons in `src/assets/icons` |

### Testing

- **Unit tests (`npm run test`)** — 20 files / 337 tests covering LRC parsing (plain, enhanced word timings, multi-timestamp, offset tag, CJK, malformed input), word timing estimates, line preparation (roles, layers, layouts, clear times), the pacing lead, every clock implementation (element interpolation, MediaSession position state, Spotify DOM fallback, fallback clock, manager selection), snapshot/engine word states, LRCLIB + NetEase + lyrics.ovh providers, scoring/queries, fuzzy cache rescue, negative cache, apiFetch error classification, circuit breaker, orchestrator races/timeouts and provider ordering, fake-LRC calibration helper, normalization, messaging guards, storage and migration, fitting, and overlay detection/keyboard behavior.
- **E2E tests (`npm run test:e2e`)** — Playwright (`tests/e2e/*.spec.ts`) launches a fresh persistent Chromium profile with the built extension loaded unpacked and runs a local fixture server (`tests/fixtures/server.mjs` on `127.0.0.1:4173`) that serves `tests/fixtures/player.html` and `tests/fixtures/tone-60s.wav` (a generated 60-second local tone). The page is opened with `?lvxTest=1`; when the background sees that flag it reads the lyrics payload from `chrome.storage.local['lvx.v2.testLyrics']` instead of calling any network service. The suite verifies:
  - activation renders the overlay and each fixture line becomes visible within 150 ms of `timestamp − 144 ms` (the deterministic lead for the fixture);
  - pausing freezes the rendered line and media time;
  - a paused seek jumps straight to the right line (snap styles, no entrance animation, no leftover moments);
  - `[` / `]` nudge and persist the per-song offset, restore it after page reload, and the HUD **SYNC** button clears it;
  - `T` / `Shift+T` cycle themes and update `data-theme` / `data-renderer`; FLOW renders seven slots with exactly five readable (center + two on each side) and the expected word states;
  - `B`, `+` / `=` and `-` update settings and survive a reload;
  - the popup reflects state and drives toggle, theme select, offset nudges, reset, and the options Sync offsets list;
  - options controls (font size, progress bar, next-line preview, reduced motion, see-through, NetEase fallback, theme gallery) update an active overlay live, persist across an options reload, and show the empty Sync/Cache states;
  - MediaSession metadata published before the overlay subscribes still reaches the overlay via the bridge heartbeat.

  **Test-only manifest tweak:** the production manifest keeps its minimal host permissions, so `npm run test:e2e` copies `dist/` to a temporary directory and adds `http://127.0.0.1/*` to `host_permissions` only in that copy. Production builds are untouched. If Chromium is not installed yet, run `npx playwright install chromium` once.

- **Manual QA matrix (per release)** — browser coverage (Chrome stable, Edge, Brave), platforms (YouTube Music desktop + video, Spotify Web, SoundCloud, plain YouTube, generic `<video>` page) and scenarios: first activation, automatic track change, pause/seek mid-song, playback rate 1.5×, fullscreen on YouTube Music, browser zoom 80–150%, multiple tabs with independent sessions, extension reload/re-enable, service worker idle > 60 s, offline start with warm cache, API outage, no-lyrics song, instrumental, track end, `Esc` vs popup hide, and shortcuts while typing in a page search box.

---

## Project structure

```text
lyricvibe-v2/
├─ esbuild.mjs                 # bundling + manifest generation + static/font/icon copy
├─ scripts/
│  ├─ gen-icons.mjs            # PNG icon generator (pure Node)
│  ├─ gen-fixture.mjs          # generates tests/fixtures/tone-60s.wav
│  └─ zip.mjs                  # artifacts/lyricvibe-v2-<version>.zip (pure Node ZIP writer)
├─ src/
│  ├─ background/              # MV3 service worker
│  │  ├─ index.ts              # session lifecycle, toggle, popup RPC, commands, message routing
│  │  ├─ orchestrator.ts       # cache → negative cache → LRCLIB → NetEase (optional) → lyrics.ovh → persist
│  │  ├─ providers/            # lrclib, netease, lyricsOvh, apiFetch (timeouts/retries/classification), scoring, queries
│  │  ├─ health.ts             # circuit breaker per provider
│  │  ├─ session.ts            # per-tab session store (chrome.storage.session)
│  │  └─ inject.ts             # scripting.executeScript helpers + tab messaging
│  ├─ bridge/index.ts          # MAIN-world MediaSession bridge (posts versioned snapshots; no commands accepted)
│  ├─ core/                    # shared, DOM-free logic
│  │  ├─ lyrics/               # lrc parser, wordTiming, prepare (roles/layers/layouts), fakeLrc, model
│  │  ├─ sync/                 # elementClock, positionClock, spotifyDomClock, fallbackClock, clockManager, engine, lead
│  │  ├─ cache/                # lyricsCache (3 tiers, LRU), negativeCache
│  │  ├─ track/                # hints + normalization/track keys
│  │  ├─ storage.ts            # settings, offsets, migration, keys + guards
│  │  ├─ messaging.ts          # typed message guards
│  │  ├─ themes.ts / platform.ts
│  ├─ overlay/                 # ISOLATED-world content script
│  │  ├─ index.ts / app.ts     # lifecycle, clock + bridge wiring, render loop, keyboard actions
│  │  ├─ detect/               # platform hints: ytmusic, youtube, spotify, soundcloud, generic, parseTitle
│  │  ├─ dom/                  # shadow host/shell, constructed stylesheet, fullscreen keeper
│  │  ├─ render/               # StageRenderer, FlowRenderer, fit (canvas), wordSpans
│  │  ├─ themes/               # tokens (14 themes), motion presets, stage/flow/hud CSS, font loader
│  │  ├─ ui/                   # hud, shortcutsPanel, errorCard, progress, preview
│  │  ├─ bridgeBus.ts / settings.ts / keyboard.ts
│  ├─ popup/                   # Preact popup (index.html, main.tsx, styles.css)
│  ├─ options/                 # Preact options page (main.tsx + sections/*)
│  └─ assets/icons/            # generated PNG icons
├─ tests/
│  ├─ unit/                    # Vitest (node environment)
│  ├─ e2e/                     # Playwright specs + helpers
│  └─ fixtures/                # player.html, server.mjs, tone-60s.wav
├─ docs/                       # PRIVACY.md, STORE_CHECKLIST.md
├─ playwright.config.ts / vitest.config.ts / eslint.config.js / tsconfig.json
└─ .github/workflows/ci.yml    # CI: typecheck, lint, unit tests, build+zip, E2E
```

### How it fits together

1. **Toggle** — the popup, the `Ctrl+Shift+L` command or the background RPC activates a tab. The background injects `bridge.js` into the page's MAIN world and `overlay.js` into the ISOLATED world, and records the tab as active in the session store.
2. **Detection** — the overlay collects track hints from platform-specific DOM adapters, the document title, MediaSession metadata and the bridge, debounces changes, and reports track changes to the background.
3. **Lyrics resolution** — the background canonicalizes the track into a `trackKey` (`artist|title`), serves from cache when possible, otherwise queries LRCLIB (cached lookup → exact `/api/get` → scored search + hydration), optionally falls back to NetEase Cloud Music (search + top-candidate lyric lookup, enabled by default), falls back to lyrics.ovh plain lyrics, and stores the result in the cache. "No lyrics" outcomes are negatively cached briefly; API failures trigger automatic retries and trip per-provider circuit breakers.
4. **Clock** — the overlay aggregates MediaSession position samples, the primary media element's own clock (anchors on play/pause/seek/rate and a 250 ms sanity check, interpolating with `performance.now()`), Spotify's DOM progress as a fallback, and a last-resort fallback clock. Large drift snaps; small drift is absorbed by the clock.
5. **Rendering** — on each animation frame while playing (and once on any state change while paused) the overlay builds a `SyncSnapshot` (line index, word states, karaoke wipe, duration) and updates the active renderer. Steady-state updates only toggle classes and set CSS custom properties; entrances/exits use WAAPI `transform`/`opacity` animations. Seeks always snap (no entrance animation, previous moments removed immediately).
6. **Pacing lead** — to keep lyrics feeling on-time without self-referential calibration, a deterministic look-ahead is derived from the song itself: `lead = −clamp(round(median line gap × 0.1), 40, 180) − clamp(round(avg words per line × 6), 0, 60)` ms, plus a small theme bias (Flow −20 ms, Soft +20 ms, Elegant +15 ms, Cosmic +10 ms). The fixture song (1.2 s median gap, 4 words per line, Samay) activates each line exactly 144 ms before its LRC timestamp.
7. **Settings & offsets** — all contexts subscribe to `chrome.storage.onChanged`, so any change made in the popup or options page applies live to an open overlay, even in a background tab. Offsets are stored per `trackKey` and applied as `lyricTime = trackTime − (lead + offset)` (positive offset shows lyrics later).

### Storage keys

All keys are namespaced `lvx.v2.`:

| Key | Area | Contents |
| --- | --- | --- |
| `lvx.v2.settings` | `local` | `{ version: 2, theme, fontSizeScale, seeThrough, reducedMotion, hudAutoHideMs, showProgressBar, showPreview, neteaseEnabled }` |
| `lvx.v2.offset.<trackKey>` | `local` | Per-song sync offset in milliseconds (removed when reset) |
| `lvx.v2.cache.<trackKey>` | `local` (+ `session` tier, memory tier) | Cached lyrics entry (raw synced/plain text, metadata, timestamps) |
| `lvx.v2.neg` | `session` | Temporary "no lyrics" markers (5 minute TTL) |
| `lvx.v2.sessions` | `session` | Per-tab session registry (active flag, status, track, hints) |
| `lvx.v2.migrated` | `local` | Marker for the one-shot v1 → v2 settings/offset migration |
| `lvx.v2.testLyrics` | `local` | Only used by the E2E fixture hook (`?lvxTest=1`) |

The v1 keys (`lvxTheme`, `lvxFontScale`, `lvxLiteMode`, `lvxOffset:*`) are read once during migration and never deleted.

---

## Permissions & privacy

- `activeTab` + `scripting` — inject the overlay and bridge into the tab where you explicitly turn lyrics on (popup click, shortcut, or toolbar command).
- `storage` — settings, offsets, cache and session state on your device.
- Host permissions for `music.youtube.com`, `www.youtube.com`, `open.spotify.com`, `soundcloud.com` — let the overlay reach those sites when activated from the popup/shortcut. Host permissions for `lrclib.net`, `music.163.com` and `api.lyrics.ovh` — the only three network destinations the extension contacts, receiving the current track's title, artist, album and duration over HTTPS. NetEase (`music.163.com`) is only contacted while the **NetEase Cloud Music fallback** toggle is on.
- No analytics, no ads, no accounts, no remote code, no remote fonts. See [docs/PRIVACY.md](docs/PRIVACY.md) for the full policy and the in-app **Settings → About & privacy** section for the same summary.

---

## Credits & third-party services

- Lyrics data: [LRCLIB](https://lrclib.net), optional [NetEase Cloud Music](https://music.163.com) and [lyrics.ovh](https://lyrics.ovh). LyricVibe is not endorsed by or affiliated with any of these services.
- Fonts: Bebas Neue, DM Sans, Syne, Unbounded, Orbitron and Playfair Display, bundled from their `@fontsource` packages under the SIL Open Font License 1.1.
- Icons and fixture audio are generated by the scripts in `scripts/` with no external dependencies.

## License

No license file is included in this repository. All rights reserved by the author unless a license is added.
